import fs from "node:fs/promises";
import path from "node:path";

// Falcon Enterprise as its own installable web app (PWA), served at /falcon/.
//
// The app's pages are the very same files as the Falcon Enterprise page in
// Claude: the owner uploads them here (with the data) as one "Falcon bundle"
// file. They are never stored in git, because this repository is public and
// the pages and data are the company's financial records.
//
// The pages talk to `window.claude.use("db")` and friends. In Claude those come
// from the artifact runtime; here /falcon/shell.js provides the same calls and
// keeps the data on this server (and a copy on each phone for offline use).

const SHELL_DIR = new URL("../falcon-shell/", import.meta.url);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

// Files anyone may load: what the phone needs to show the icon, splash and login.
const PUBLIC_SHELL = new Set([
  "manifest.webmanifest", "sw.js", "login.html", "icon.svg",
  "icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon.png",
]);
// Files only a logged-in owner may load.
const PRIVATE_SHELL = new Set(["shell.js", "safe-sheet.js", "setup.html"]);

export const FALCON_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://cdnjs.cloudflare.com",
  "worker-src 'self' blob: https://cdnjs.cloudflare.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const HEAD_TAGS = `<meta name="theme-color" content="#22267a"><link rel="manifest" href="/falcon/manifest.webmanifest"><link rel="apple-touch-icon" href="/falcon/apple-touch-icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"><meta name="apple-mobile-web-app-title" content="Falcon"><script src="/falcon/safe-sheet.js"></script><script src="/falcon/shell.js"></script>`;

// Puts the shell first in <head>, so `window.claude` exists before the page's own scripts run.
export function injectShell(html) {
  const match = html.match(/<head[^>]*>/i);
  if (match) return html.replace(match[0], match[0] + HEAD_TAGS);
  return HEAD_TAGS + html;
}

// A bundle file is JSON: { app: { version, files: { "index.html": "<text>", ... } }, docs: [ { path, data } ] }.
// Either part may be left out.
export function validateBundle(bundle) {
  if (!bundle || typeof bundle !== "object") throw Object.assign(new Error("That is not a Falcon bundle file."), { status: 400 });
  const out = {};
  if (bundle.app) {
    const files = bundle.app.files ?? {};
    if (typeof files["index.html"] !== "string") throw Object.assign(new Error("The bundle has no index.html."), { status: 400 });
    out.app = { version: String(bundle.app.version ?? ""), uploaded: new Date().toISOString(), files: {} };
    for (const [p, body] of Object.entries(files)) {
      const clean = cleanPath(p);
      if (!clean || typeof body !== "string") throw Object.assign(new Error(`Bad file in bundle: ${p}`), { status: 400 });
      out.app.files[clean] = { type: TYPES[path.extname(clean)] ?? "application/octet-stream", body };
    }
  }
  if (bundle.docs) {
    if (!Array.isArray(bundle.docs)) throw Object.assign(new Error("Bundle docs must be a list."), { status: 400 });
    out.docs = bundle.docs.map((d) => ({ path: d.path, data: d.data }));
  }
  if (!out.app && !out.docs) throw Object.assign(new Error("The bundle has neither app files nor data."), { status: 400 });
  return out;
}

function cleanPath(p) {
  if (typeof p !== "string") return null;
  const parts = p.split("/").filter(Boolean);
  if (!parts.length || parts.some((s) => s === "." || s === ".." || s.includes("\\"))) return null;
  return parts.join("/");
}

const SAMPLE_SYSTEM = "You are the helper inside Falcon Enterprise, the management app of Falcon Power Systems, an Egyptian fire-protection and MEP contractor. Answer from the figures you are given; never invent numbers. Amounts are in EGP.";

// Builds one Claude request for the page's "Ask" and "read this sheet" features.
export function buildSampleRequest({ model, messages, tools, json, system }) {
  const request = {
    model,
    max_tokens: 8000,
    system: [system, json ? "Reply with one JSON object only, no other text." : "", SAMPLE_SYSTEM].filter(Boolean).join("\n\n"),
    messages,
  };
  if (Array.isArray(tools) && tools.length) {
    request.tools = tools.map((t) => ({ name: String(t.name), description: String(t.description ?? ""), input_schema: t.input_schema ?? { type: "object", properties: {} } }));
  }
  return request;
}

export function createFalcon({ store, client, model, aiEnabled, durable }) {
  // One write at a time, so two quick edits to the same document never lose each other.
  let queue = Promise.resolve();
  const serial = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };
  let appCache = null;

  async function app() {
    if (!appCache) appCache = await store.getApp();
    return appCache;
  }

  async function shellFile(name) {
    return fs.readFile(new URL(name, SHELL_DIR));
  }

  return {
    // Serves /falcon/... . `authed` says whether the visitor is logged in.
    async page(url, authed, res, headers) {
      let rel = url.pathname.replace(/^\/falcon\/?/, "");
      if (rel === "" || rel.endsWith("/")) rel += "index.html";
      const send = (status, type, body, extra = {}) => {
        res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-cache", ...headers, ...extra });
        res.end(body);
      };

      if (PUBLIC_SHELL.has(rel)) {
        const extra = rel === "sw.js" ? { "Service-Worker-Allowed": "/falcon/" } : {};
        return send(200, TYPES[path.extname(rel)], await shellFile(rel), extra);
      }
      if (!authed) {
        // Pages send the visitor to the login screen; anything else just says no.
        if (rel.endsWith(".html")) {
          res.writeHead(302, { Location: `/falcon/login.html?next=${encodeURIComponent(url.pathname)}`, "Cache-Control": "no-store" });
          return res.end();
        }
        return send(401, "text/plain", "Please log in.");
      }
      if (PRIVATE_SHELL.has(rel)) return send(200, TYPES[path.extname(rel)], await shellFile(rel));

      const current = await app();
      const clean = cleanPath(rel);
      if (!current) {
        if (rel === "index.html") {
          res.writeHead(302, { Location: "/falcon/setup.html", "Cache-Control": "no-store" });
          return res.end();
        }
        return send(404, "text/plain", "Not found.");
      }
      const file = clean && current.files[clean];
      if (!file) return send(404, "text/plain", "Not found.");
      const body = file.type.startsWith("text/html") ? injectShell(file.body) : file.body;
      return send(200, file.type, body);
    },

    async info() {
      const current = await app();
      return {
        store: store.kind,
        durable,
        ai: aiEnabled,
        app: current ? { version: current.version, uploaded: current.uploaded, files: Object.keys(current.files).length } : null,
      };
    },

    sync(since) {
      return store.changesSince(Number.isFinite(since) && since > 0 ? since : 0);
    },

    write(ops) {
      if (!Array.isArray(ops) || !ops.length || ops.length > 500) {
        throw Object.assign(new Error("Send between 1 and 500 changes."), { status: 400 });
      }
      return serial(() => store.write(ops));
    },

    async importBundle(raw) {
      const bundle = validateBundle(raw);
      return serial(async () => {
        const result = {};
        if (bundle.app) {
          await store.setApp(bundle.app);
          appCache = null;
          result.app = { version: bundle.app.version, files: Object.keys(bundle.app.files).length };
        }
        if (bundle.docs) {
          const bad = bundle.docs.find((d) => !d || typeof d.data !== "object" || d.data === null || !/^[^/]+(\/[^/]+)*$/.test(d.path ?? "") || d.path.split("/").length % 2);
          if (bad) throw Object.assign(new Error(`Bad document in bundle: ${bad?.path}`), { status: 400 });
          result.data = await store.replaceAll(bundle.docs);
        }
        return result;
      });
    },

    async sample(body) {
      if (!aiEnabled || !client) throw Object.assign(new Error("Asking Claude is switched off in this app (it is not free)."), { status: 503, code: "not_granted" });
      const { messages, tools, json, system } = body ?? {};
      if (!Array.isArray(messages) || !messages.length) throw Object.assign(new Error("No messages."), { status: 400 });
      const response = await client.messages.create(buildSampleRequest({ model, messages, tools, json, system }));
      return { content: response.content, stop_reason: response.stop_reason };
    },
  };
}
