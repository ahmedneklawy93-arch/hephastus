// Pieces of the Falcon phone app shared by the Node server (src/server.js)
// and the Cloudflare Worker (falcon-worker/). No Node-only imports here.

export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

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

export function cleanPath(p) {
  if (typeof p !== "string") return null;
  const parts = p.split("/").filter(Boolean);
  if (!parts.length || parts.some((s) => s === "." || s === ".." || s.includes("\\"))) return null;
  return parts.join("/");
}

const PATH_RE = /^[^/\s][^/]*(\/[^/\s][^/]*)*$/;

export function isDocPath(p) {
  return typeof p === "string" && p.length <= 400 && PATH_RE.test(p) && p.split("/").length % 2 === 0;
}

// Firestore-style update: top-level keys replace fields; "a.b" sets a nested field.
export function applyUpdate(current, patch) {
  const out = structuredClone(current ?? {});
  for (const [key, value] of Object.entries(patch ?? {})) {
    const parts = key.split(".");
    let node = out;
    for (const part of parts.slice(0, -1)) {
      if (node[part] === null || typeof node[part] !== "object" || Array.isArray(node[part])) node[part] = {};
      node = node[part];
    }
    node[parts.at(-1)] = value;
  }
  return out;
}
