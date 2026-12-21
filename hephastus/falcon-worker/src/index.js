// Falcon Enterprise as its own phone app, on Cloudflare's free plan (no card needed).
//
// Same app and same /falcon/ addresses as the Node server in ../src/server.js:
// the shell files (login, icon, service worker, the window.claude stand-in) come
// from ../falcon-shell, packed into the script by build-shell.mjs; the app's own pages and all its data live in a D1
// database, uploaded by the owner at /falcon/setup.html. Nothing private is in git.
//
// The free plan gives each request very little CPU time, so this worker never
// parses big JSON: documents are stored and sent as JSON text, long lists go out
// in pages, and the setup page uploads a bundle in small pieces.

import SHELL from "./shell-files.js";
import { TYPES, FALCON_CSP, injectShell, cleanPath, isDocPath, applyUpdate } from "../../src/falcon-shared.js";

const SESSION_DAYS = 30;
const RENEW_DAYS = 20;
const MAX_FAILED_LOGINS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const PAGE_SIZE = 250;
const CHUNK = 400 * 1024;
const MAX_OPS = 500;

// Shell files anyone may load (what the phone needs for the icon, splash and login).
const PUBLIC_SHELL = new Set([
  "manifest.webmanifest", "sw.js", "login.html", "icon.svg",
  "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
]);
const PRIVATE_SHELL = new Set(["shell.js", "safe-sheet.js", "setup.html"]);
const ICON_ALIAS = {
  "icons/icon-32.png": "icon-192.png",
  "icons/icon-180.png": "apple-touch-icon.png",
  "icons/icon-192.png": "icon-192.png",
  "icons/icon-512.png": "icon-512.png",
  "icons/falcon.ico": "icon-192.png",
};

// With READ_ONLY set, this copy only shows data: Falcon Enterprise in Claude is
// where entries are made, and a fresh copy is uploaded from it when wanted.
function readOnlyBanner(app) {
  const when = app.version ? String(app.version).replace(/[<>&"]/g, "") : "";
  return `<div id="falcon-readonly" style="position:fixed;left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:2147483000;background:#22267a;color:#fff;font:600 12px system-ui,sans-serif;padding:6px 12px;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.25);pointer-events:none;white-space:nowrap">View only${when ? " · " + when : ""}</div>`;
}

const SECURITY = {
  "Content-Security-Policy": FALCON_CSP,
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const enc = new TextEncoder();

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(value));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const x = new Uint8Array(ha), y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

export async function createSessionToken(secret, now = Date.now()) {
  const expires = String(now + SESSION_DAYS * 86400000);
  return `${expires}.${await hmac(secret, expires)}`;
}

export async function sessionExpiry(token, secret, now = Date.now()) {
  if (!token) return null;
  const [expires, signature] = token.split(".");
  if (!expires || !signature || !(await safeEqual(signature, await hmac(secret, expires)))) return null;
  return Number(expires) > now ? Number(expires) : null;
}

function readCookie(request, name) {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function sessionCookie(token, maxAge) {
  return `session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

function json(body, status = 200, headers = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

function randomId() {
  return [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- storage (D1) ---------- */

// The tables make themselves on first use, so a deploy needs no extra step.
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)",
  "CREATE TABLE IF NOT EXISTS docs (epoch TEXT NOT NULL, path TEXT NOT NULL, data TEXT, rev INTEGER NOT NULL, PRIMARY KEY (epoch, path))",
  "CREATE INDEX IF NOT EXISTS docs_rev ON docs (epoch, rev)",
  "CREATE TABLE IF NOT EXISTS files (app TEXT NOT NULL, path TEXT NOT NULL, n INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (app, path, n))",
  "CREATE TABLE IF NOT EXISTS failed_logins (t INTEGER NOT NULL)",
];
let schemaReady = null;
function ensureSchema(db) {
  schemaReady ??= db.batch(SCHEMA.map((q) => db.prepare(q))).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

// Password and session key: from Cloudflare secrets if set, otherwise kept in
// the database (the owner chooses the password on first visit; the key is random).
async function sessionSecret(env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  let secret = await getMeta(env.DB, "secret");
  if (!secret) {
    await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('secret', ?)").bind(randomId() + randomId() + randomId()).run();
    secret = await getMeta(env.DB, "secret");
  }
  return secret;
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 50000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function passwordIsSet(env) {
  return Boolean(env.APP_PASSWORD) || Boolean(await getMeta(env.DB, "password"));
}

async function checkPassword(env, password) {
  if (env.APP_PASSWORD) return safeEqual(password, env.APP_PASSWORD);
  const raw = await getMeta(env.DB, "password");
  if (!raw) return false;
  const { salt, hash } = JSON.parse(raw);
  return safeEqual(await hashPassword(password, salt), hash);
}

async function getMeta(db, k) {
  const row = await db.prepare("SELECT v FROM meta WHERE k = ?").bind(k).first();
  return row ? row.v : null;
}

async function epochAndRev(db) {
  const { results } = await db.prepare("SELECT k, v FROM meta WHERE k IN ('epoch', 'rev')").all();
  const m = Object.fromEntries(results.map((r) => [r.k, r.v]));
  let epoch = m.epoch;
  if (!epoch) {
    await db.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('epoch', ?)").bind(randomId()).run();
    epoch = await getMeta(db, "epoch");
  }
  return { epoch, rev: Number(m.rev ?? 0) };
}

// Changes after revision `since`, as JSON text built by hand (cheap on CPU).
// A first load (since 0) skips deletion markers. Long lists come in pages.
export async function changesSince(db, since, page) {
  const { epoch, rev } = await epochAndRev(db);
  const offset = Math.max(0, Number(page) || 0);
  const { results } = await db
    .prepare(`SELECT path, data, rev FROM docs WHERE epoch = ? AND rev > ?${since > 0 ? "" : " AND data IS NOT NULL"} ORDER BY rev, path LIMIT ? OFFSET ?`)
    .bind(epoch, since, PAGE_SIZE + 1, offset)
    .all();
  const more = results.length > PAGE_SIZE;
  const rows = more ? results.slice(0, PAGE_SIZE) : results;
  const docs = rows.map((r) => `{"path":${JSON.stringify(r.path)},"data":${r.data ?? "null"},"rev":${r.rev}}`).join(",");
  return `{"epoch":${JSON.stringify(epoch)},"rev":${rev},"docs":[${docs}]${more ? `,"next":"${offset + PAGE_SIZE}"` : ""}}`;
}

export async function writeOps(db, ops) {
  if (!Array.isArray(ops) || !ops.length || ops.length > MAX_OPS) throw new HttpError(400, `Send between 1 and ${MAX_OPS} changes.`);
  const { epoch } = await epochAndRev(db);
  const paths = [...new Set(ops.map((op) => op?.path).filter(isDocPath))];
  const current = new Map();
  for (let i = 0; i < paths.length; i += 90) {
    const slice = paths.slice(i, i + 90);
    const { results } = await db
      .prepare(`SELECT path, data FROM docs WHERE epoch = ? AND path IN (${slice.map(() => "?").join(",")})`)
      .bind(epoch, ...slice)
      .all();
    for (const r of results) current.set(r.path, r.data == null ? null : JSON.parse(r.data));
  }
  const changed = new Map();
  for (const op of ops) {
    if (!isDocPath(op?.path)) throw new HttpError(400, `Bad document path: ${op?.path}`);
    const doc = changed.has(op.path) ? changed.get(op.path) : current.get(op.path) ?? null;
    if (op.op === "set") {
      if (!op.data || typeof op.data !== "object") throw new HttpError(400, "set needs data");
      changed.set(op.path, op.merge ? { ...(doc ?? {}), ...op.data } : op.data);
    } else if (op.op === "update") {
      if (doc == null) throw new HttpError(404, `No document to update: ${op.path}`);
      changed.set(op.path, applyUpdate(doc, op.data));
    } else if (op.op === "delete") {
      changed.set(op.path, null);
    } else {
      throw new HttpError(400, `Unknown operation: ${op?.op}`);
    }
  }
  const bumped = await db
    .prepare("INSERT INTO meta (k, v) VALUES ('rev', ?) ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + ? RETURNING v")
    .bind(String(changed.size), changed.size)
    .first();
  const rev = Number(bumped.v);
  let r = rev - changed.size;
  const statements = [];
  const docs = [];
  for (const [p, data] of changed) {
    r += 1;
    statements.push(
      db.prepare("INSERT INTO docs (epoch, path, data, rev) VALUES (?, ?, ?, ?) ON CONFLICT(epoch, path) DO UPDATE SET data = excluded.data, rev = excluded.rev")
        .bind(epoch, p, data === null ? null : JSON.stringify(data), r),
    );
    docs.push({ path: p, data, rev: r });
  }
  await db.batch(statements);
  return { epoch, rev, docs };
}

async function loadApp(db) {
  const raw = await getMeta(db, "app");
  return raw ? JSON.parse(raw) : null;
}

async function appFile(db, app, rel) {
  const info = app.files[rel];
  if (!info) return null;
  const { results } = await db.prepare("SELECT body FROM files WHERE app = ? AND path = ? ORDER BY n").bind(app.id, rel).all();
  return { type: info.type, body: results.map((r) => r.body).join("") };
}

/* ---------- import in pieces ---------- */
// begin -> files one by one -> docs 100 at a time -> commit. Pieces wait under a
// new id; commit switches to them in one step and clears the old ones.

async function importBegin(db) {
  const id = randomId();
  await db.prepare("INSERT INTO meta (k, v) VALUES (?, ?)").bind(`import:${id}`, JSON.stringify({ files: {}, started: Date.now() })).run();
  return { id };
}

async function pendingImport(db, id) {
  if (!/^[0-9a-f]{12}$/.test(id ?? "")) throw new HttpError(400, "Unknown upload.");
  const raw = await getMeta(db, `import:${id}`);
  if (!raw) throw new HttpError(400, "Unknown upload. Start again.");
  return JSON.parse(raw);
}

async function importFile(db, id, path, body) {
  const pending = await pendingImport(db, id);
  const clean = cleanPath(path);
  if (!clean) throw new HttpError(400, `Bad file in bundle: ${path}`);
  const ext = clean.match(/\.[^./]+$/)?.[0] ?? "";
  const statements = [db.prepare("DELETE FROM files WHERE app = ? AND path = ?").bind(id, clean)];
  const parts = Math.max(1, Math.ceil(body.length / CHUNK));
  for (let n = 0; n < parts; n++) {
    statements.push(db.prepare("INSERT INTO files (app, path, n, body) VALUES (?, ?, ?, ?)").bind(id, clean, n, body.slice(n * CHUNK, (n + 1) * CHUNK)));
  }
  pending.files[clean] = { type: TYPES[ext] ?? "application/octet-stream" };
  statements.push(db.prepare("UPDATE meta SET v = ? WHERE k = ?").bind(JSON.stringify(pending), `import:${id}`));
  await db.batch(statements);
  return { ok: true };
}

async function importDocs(db, id, docs) {
  await pendingImport(db, id);
  if (!Array.isArray(docs) || docs.length > 200) throw new HttpError(400, "Send up to 200 records at a time.");
  const bad = docs.find((d) => !d || typeof d.data !== "object" || d.data === null || !isDocPath(d.path));
  if (bad) throw new HttpError(400, `Bad document in bundle: ${bad?.path}`);
  if (!docs.length) return { ok: true };
  await db.batch(docs.map((d) =>
    db.prepare("INSERT INTO docs (epoch, path, data, rev) VALUES (?, ?, ?, 1) ON CONFLICT(epoch, path) DO UPDATE SET data = excluded.data")
      .bind(`import:${id}`, d.path, JSON.stringify(d.data)),
  ));
  return { ok: true };
}

async function importCommit(db, { id, version, app, data }) {
  const pending = await pendingImport(db, id);
  const result = {};
  const statements = [];
  if (app) {
    if (!pending.files["index.html"]) throw new HttpError(400, "The bundle has no index.html.");
    const meta = { id, version: String(version ?? ""), uploaded: new Date().toISOString(), files: pending.files };
    statements.push(
      db.prepare("INSERT INTO meta (k, v) VALUES ('app', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(JSON.stringify(meta)),
      db.prepare("DELETE FROM files WHERE app <> ?").bind(id),
    );
    result.app = { version: meta.version, files: Object.keys(meta.files).length };
  } else {
    statements.push(db.prepare("DELETE FROM files WHERE app = ?").bind(id));
  }
  if (data) {
    const epoch = randomId();
    const count = await db.prepare("SELECT COUNT(*) AS c FROM docs WHERE epoch = ?").bind(`import:${id}`).first();
    statements.push(
      db.prepare("DELETE FROM docs WHERE epoch <> ?").bind(`import:${id}`),
      db.prepare("UPDATE docs SET epoch = ? WHERE epoch = ?").bind(epoch, `import:${id}`),
      db.prepare("INSERT INTO meta (k, v) VALUES ('epoch', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(epoch),
      db.prepare("INSERT INTO meta (k, v) VALUES ('rev', '1') ON CONFLICT(k) DO UPDATE SET v = '1'"),
    );
    result.data = { epoch, rev: 1, count: count.c };
  } else {
    statements.push(db.prepare("DELETE FROM docs WHERE epoch = ?").bind(`import:${id}`));
  }
  statements.push(db.prepare("DELETE FROM meta WHERE k = ?").bind(`import:${id}`));
  await db.batch(statements);
  return result;
}

/* ---------- requests ---------- */

// Shell files are packed into the script, or, when SHELL_BASE is set (a pinned
// raw.githubusercontent.com folder of this public repository), read from there.
async function shellAsset(env, request, rel, extra = {}) {
  let body;
  if (env.SHELL_BASE && !SHELL[rel]) {
    const res = await fetch(`${env.SHELL_BASE}/${rel}`, { cf: { cacheTtl: 86400, cacheEverything: true } });
    if (!res.ok) return new Response("Not found.", { status: 404 });
    body = await res.arrayBuffer();
  } else {
    const file = SHELL[rel];
    if (!file) return new Response("Not found.", { status: 404 });
    body = file.text ?? Uint8Array.from(atob(file.b64), (c) => c.charCodeAt(0));
  }
  const ext = rel.match(/\.[^.]+$/)?.[0] ?? "";
  return new Response(body, { headers: { "Content-Type": TYPES[ext] ?? "application/octet-stream", "Cache-Control": "no-cache", ...SECURITY, ...extra } });
}

function redirect(location, status = 302) {
  return new Response(null, { status, headers: { Location: location, "Cache-Control": "no-store" } });
}

async function page(request, env, url, authed) {
  let rel = url.pathname.replace(/^\/falcon\/?/, "");
  if (rel === "" || rel.endsWith("/")) rel += "index.html";
  if (PUBLIC_SHELL.has(rel)) return shellAsset(env, request, rel, rel === "sw.js" ? { "Service-Worker-Allowed": "/falcon/" } : {});
  if (!authed) {
    if (rel.endsWith(".html")) return redirect(`/falcon/login.html?next=${encodeURIComponent(url.pathname)}`);
    return new Response("Please log in.", { status: 401 });
  }
  if (PRIVATE_SHELL.has(rel)) return shellAsset(env, request, rel);
  const app = await loadApp(env.DB);
  if (!app) return rel === "index.html" ? redirect("/falcon/setup.html") : new Response("Not found.", { status: 404 });
  const clean = cleanPath(rel);
  // The page's own icons are images, which a bundle doesn't carry: serve the app's logo icons instead.
  if (clean && ICON_ALIAS[clean]) return shellAsset(env, request, ICON_ALIAS[clean]);
  const file = clean && (await appFile(env.DB, app, clean));
  if (!file) return new Response("Not found.", { status: 404 });
  let body = file.type.startsWith("text/html") ? injectShell(file.body) : file.body;
  if (env.READ_ONLY && file.type.startsWith("text/html")) {
    const end = body.lastIndexOf("</body>");
    body = end < 0 ? body + readOnlyBanner(app) : body.slice(0, end) + readOnlyBanner(app) + body.slice(end);
  }
  return new Response(body, { headers: { "Content-Type": file.type, "Cache-Control": "no-cache", ...SECURITY } });
}

async function login(request, env) {
  const db = env.DB;
  const now = Date.now();
  await db.prepare("DELETE FROM failed_logins WHERE t < ?").bind(now - LOGIN_WINDOW_MS).run();
  const { c } = await db.prepare("SELECT COUNT(*) AS c FROM failed_logins").first();
  if (c >= MAX_FAILED_LOGINS) return json({ error: "Too many wrong passwords. Try again in 15 minutes." }, 429);
  const body = await request.json().catch(() => ({}));
  if (typeof body.password !== "string" || !(await checkPassword(env, body.password))) {
    await db.prepare("INSERT INTO failed_logins (t) VALUES (?)").bind(now).run();
    return json({ error: "Wrong password." }, 401);
  }
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(await createSessionToken(await sessionSecret(env), now), SESSION_DAYS * 86400) });
}

// First visit only: the owner chooses the password. Once one is set this refuses.
async function choosePassword(request, env) {
  const { password } = await request.json().catch(() => ({}));
  if (env.APP_PASSWORD) return json({ error: "A password is already set. Log in with it." }, 409);
  if (typeof password !== "string" || password.length < 8) return json({ error: "Use at least 8 characters." }, 400);
  const salt = randomId();
  const { meta } = await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES ('password', ?)")
    .bind(JSON.stringify({ salt, hash: await hashPassword(password, salt) })).run();
  if (!meta.changes) return json({ error: "A password is already set. Log in with it." }, 409);
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(await createSessionToken(await sessionSecret(env)), SESSION_DAYS * 86400) });
}

async function falconApi(request, env, url, expiry) {
  const db = env.DB;
  const route = `${request.method} ${url.pathname.slice("/api/falcon".length)}`;
  switch (route) {
    case "GET /info": {
      const app = await loadApp(db);
      return json({
        store: "d1",
        durable: true,
        parts: true,
        ai: false,
        readOnly: Boolean(env.READ_ONLY),
        app: app ? { version: app.version, uploaded: app.uploaded, files: Object.keys(app.files).length } : null,
      });
    }
    case "GET /sync": {
      const headers = {};
      if (expiry - Date.now() < RENEW_DAYS * 86400000) {
        headers["Set-Cookie"] = sessionCookie(await createSessionToken(await sessionSecret(env)), SESSION_DAYS * 86400);
      }
      const since = Number(url.searchParams.get("since") ?? 0);
      return json(await changesSince(db, Number.isFinite(since) && since > 0 ? since : 0, url.searchParams.get("page")), 200, headers);
    }
    case "POST /write": {
      if (env.READ_ONLY) throw new HttpError(403, "This is a view-only copy. Make changes in Falcon Enterprise in Claude.", "read_only");
      const { ops } = await request.json();
      return json(await writeOps(db, ops));
    }
    case "POST /import/begin":
      return json(await importBegin(db));
    case "POST /import/file":
      return json(await importFile(db, url.searchParams.get("id"), url.searchParams.get("path"), await request.text()));
    case "POST /import/docs": {
      const { id, docs } = await request.json();
      return json(await importDocs(db, id, docs));
    }
    case "POST /import/commit":
      return json(await importCommit(db, await request.json()));
    case "POST /import":
      throw new HttpError(400, "Please reload the setup page and upload again.");
    case "POST /sample":
      // Asking Claude costs money, so it stays off here; safe sheets use the free reader.
      throw new HttpError(503, "Asking Claude is switched off in this app (it is not free).", "not_granted");
    default:
      return json({ error: "Not found." }, 404);
  }
}

async function route(request, env) {
  const url = new URL(request.url);
  if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    url.protocol = "https:";
    return redirect(url.toString(), 301);
  }
  if (url.pathname === "/" || url.pathname === "/falcon") return redirect("/falcon/", 301);
  if (url.pathname === "/health") return new Response("ok");
  if (request.method === "POST" && url.pathname === "/falcon/share") return redirect("/falcon/#safe", 303);
  await ensureSchema(env.DB);
  const secret = await sessionSecret(env);
  if (request.method === "GET" && url.pathname.startsWith("/falcon/")) {
    const authed = (await sessionExpiry(readCookie(request, "session"), secret)) !== null;
    return page(request, env, url, authed);
  }
  if (request.method === "GET" && url.pathname === "/api/first-run") return json({ choosePassword: !(await passwordIsSet(env)) });
  if (request.method === "POST" && url.pathname === "/api/first-run") return choosePassword(request, env);
  if (request.method === "POST" && url.pathname === "/api/login") return login(request, env);
  if (!url.pathname.startsWith("/api/")) return new Response("Not found.", { status: 404 });
  const expiry = await sessionExpiry(readCookie(request, "session"), secret);
  if (expiry === null) return json({ error: "Please log in." }, 401);
  if (request.method === "POST" && url.pathname === "/api/logout") return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
  if (url.pathname.startsWith("/api/falcon/")) return falconApi(request, env, url, expiry);
  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, ...(error.code ? { code: error.code } : {}) }, error.status);
      if (error instanceof SyntaxError) return json({ error: "That request was not valid JSON." }, 400);
      console.error(error);
      return json({ error: "Something went wrong." }, 500);
    }
  },
};
