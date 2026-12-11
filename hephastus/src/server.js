import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { createStore } from "./store.js";
import { createAssistant } from "./assistant.js";
import Anthropic from "@anthropic-ai/sdk";
import { createFalcon, FALCON_CSP } from "./falcon.js";
import { createFalconStore } from "./falcon-store.js";

const SESSION_DAYS = 30;
const MAX_BODY_BYTES = 64 * 1024;
// Falcon writes and photos of sheets are bigger; a full bundle (app + data) is a few MB.
const FALCON_BODY_BYTES = 8 * 1024 * 1024;
const FALCON_BUNDLE_BYTES = 40 * 1024 * 1024;
// A phone that keeps using the Falcon app stays logged in: its session is renewed
// when fewer than this many days are left.
const RENEW_DAYS = 20;
const MAX_MESSAGE_CHARS = 20000;
// After this many wrong passwords, logins pause for the rest of the window.
const MAX_FAILED_LOGINS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const PAGE = new URL("../public/index.html", import.meta.url);

function sign(value, secret) {
  return crypto.createHmac("sha256", secret).update(value).digest("hex");
}

function safeEqual(a, b) {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// A session is "<expiry time>.<signature>", so it can't be forged without the secret.
export function createSessionToken(secret, now = Date.now()) {
  const expires = String(now + SESSION_DAYS * 24 * 60 * 60 * 1000);
  return `${expires}.${sign(expires, secret)}`;
}

export function isValidSession(token, secret, now = Date.now()) {
  return sessionExpiry(token, secret, now) !== null;
}

// The expiry time of a valid session, or null.
export function sessionExpiry(token, secret, now = Date.now()) {
  if (!token) return null;
  const [expires, signature] = token.split(".");
  if (!expires || !signature || !safeEqual(signature, sign(expires, secret))) return null;
  return Number(expires) > now ? Number(expires) : null;
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

async function readJson(req, limit = MAX_BODY_BYTES) {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) {
    throw Object.assign(new Error("Expected JSON"), { status: 415 });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Message too large"), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw Object.assign(new Error("Invalid JSON"), { status: 400 });
  }
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

export function createServer({ password, sessionSecret, assistant, store, falcon = null, log = console }) {
  const failedLogins = [];
  // Chat messages are answered one at a time so the history never gets mixed up.
  let queue = Promise.resolve();

  function sessionCookie(req, token, maxAgeSeconds) {
    // Render and most hosts terminate HTTPS in front of the app and say so in this header.
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    return `session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secure}`;
  }

  async function route(req, res) {
    const url = new URL(req.url, "http://localhost");

    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
      });
      res.end(await fs.readFile(PAGE));
      return;
    }

    if (falcon && req.method === "POST" && url.pathname === "/falcon/share") {
      // Normally the app's service worker takes shared files; without it, just open the app.
      res.writeHead(303, { Location: "/falcon/#safe" }).end();
      return;
    }

    if (falcon && req.method === "GET" && (url.pathname === "/falcon" || url.pathname.startsWith("/falcon/"))) {
      if (url.pathname === "/falcon") {
        res.writeHead(301, { Location: "/falcon/" }).end();
        return;
      }
      const authed = isValidSession(readCookie(req, "session"), sessionSecret);
      await falcon.page(url, authed, res, {
        "Content-Security-Policy": FALCON_CSP,
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/login") {
      const now = Date.now();
      while (failedLogins.length && failedLogins[0] < now - LOGIN_WINDOW_MS) failedLogins.shift();
      if (failedLogins.length >= MAX_FAILED_LOGINS) {
        sendJson(res, 429, { error: "Too many wrong passwords. Try again in 15 minutes." });
        return;
      }
      const body = await readJson(req);
      if (typeof body.password !== "string" || !safeEqual(body.password, password)) {
        failedLogins.push(now);
        sendJson(res, 401, { error: "Wrong password." });
        return;
      }
      const token = createSessionToken(sessionSecret, now);
      sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, token, SESSION_DAYS * 24 * 60 * 60) });
      return;
    }

    if (!url.pathname.startsWith("/api/")) {
      res.writeHead(404).end();
      return;
    }

    const expiry = sessionExpiry(readCookie(req, "session"), sessionSecret);
    if (expiry === null) {
      sendJson(res, 401, { error: "Please log in." });
      return;
    }

    if (falcon && url.pathname.startsWith("/api/falcon/")) {
      await falconApi(req, res, url, expiry);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/logout") {
      sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/state") {
      sendJson(res, 200, { messages: await store.getHistory(), facts: await store.getFacts() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/chat") {
      const { message } = await readJson(req);
      if (typeof message !== "string" || !message.trim()) {
        sendJson(res, 400, { error: "Empty message." });
        return;
      }
      if (message.length > MAX_MESSAGE_CHARS) {
        sendJson(res, 413, { error: "That message is too long." });
        return;
      }
      const turn = queue.then(() => assistant.reply(message.trim()));
      queue = turn.catch(() => {});
      sendJson(res, 200, { reply: await turn });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/reset") {
      await store.setHistory([]);
      sendJson(res, 200, { ok: true });
      return;
    }

    const factMatch = url.pathname.match(/^\/api\/facts\/(\d+)$/);
    if (req.method === "DELETE" && factMatch) {
      const facts = await store.getFacts();
      const index = Number(factMatch[1]);
      if (index >= facts.length) {
        sendJson(res, 404, { error: "No such fact." });
        return;
      }
      facts.splice(index, 1);
      await store.setFacts(facts);
      sendJson(res, 200, { facts });
      return;
    }

    sendJson(res, 404, { error: "Not found." });
  }

  async function falconApi(req, res, url, expiry) {
    const route = `${req.method} ${url.pathname.slice("/api/falcon".length)}`;
    if (route === "GET /info") {
      sendJson(res, 200, await falcon.info());
      return;
    }
    if (route === "GET /sync") {
      const headers = {};
      if (expiry - Date.now() < RENEW_DAYS * 24 * 60 * 60 * 1000) {
        headers["Set-Cookie"] = sessionCookie(req, createSessionToken(sessionSecret), SESSION_DAYS * 24 * 60 * 60);
      }
      sendJson(res, 200, await falcon.sync(Number(url.searchParams.get("since") ?? 0)), headers);
      return;
    }
    if (route === "POST /write") {
      const { ops } = await readJson(req, FALCON_BODY_BYTES);
      sendJson(res, 200, await falcon.write(ops));
      return;
    }
    if (route === "POST /import") {
      sendJson(res, 200, await falcon.importBundle(await readJson(req, FALCON_BUNDLE_BYTES)));
      return;
    }
    if (route === "POST /sample") {
      try {
        sendJson(res, 200, await falcon.sample(await readJson(req, FALCON_BODY_BYTES)));
      } catch (error) {
        // Our own refusals (AI switched off, bad request) pass through; Claude API errors become a short code.
        if (error.code === "not_granted" || error.status === 400 && !error.error) throw error;
        const status = error.status === 429 ? 429 : 502;
        log.error(error);
        sendJson(res, status, { error: "Claude could not answer just now.", code: status === 429 ? "rate_limited" : "failed" });
      }
      return;
    }
    sendJson(res, 404, { error: "Not found." });
  }

  return http.createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (error) {
      if (error.status) {
        sendJson(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) });
        return;
      }
      log.error(error);
      if (!res.headersSent) sendJson(res, 500, { error: "Something went wrong on my side. Please try again." });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig();
  const store = createStore(config);
  const assistant = config.chatEnabled
    ? createAssistant(config, store)
    : { reply: async () => "The chat is switched off: no Claude API key is set. Falcon Enterprise works at /falcon/." };
  const falcon = createFalcon({
    store: createFalconStore(config),
    client: config.falconAi ? new Anthropic() : null,
    model: config.model,
    aiEnabled: config.falconAi,
    // Render's free plan wipes the disk on every restart, so file storage there would lose data.
    durable: Boolean(config.upstash) || !process.env.RENDER,
  });
  const server = createServer({
    password: config.password,
    sessionSecret: config.sessionSecret,
    assistant,
    store,
    falcon,
  });
  // Claude can take a while on hard questions; don't let Node cut the request off.
  server.requestTimeout = 0;
  server.listen(config.port, () => {
    console.log(`Hephastus listening on port ${config.port}${config.chatEnabled ? ` with ${config.model}` : " (chat off: no Claude API key)"}`);
  });
}
