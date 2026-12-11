/* Falcon Enterprise service worker: lets the installed app open with no internet,
 * and receives safe sheets shared from WhatsApp (Android "Share > Falcon"). */
const VERSION = "falcon-sw-1";
const PAGES = "falcon-pages-" + VERSION;
const LIBS = "falcon-libs-" + VERSION;
const SHELL = ["/falcon/manifest.webmanifest", "/falcon/icon.svg", "/falcon/icon-192.png", "/falcon/login.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(PAGES).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if ((key.startsWith("falcon-pages-") || key.startsWith("falcon-libs-")) && key !== PAGES && key !== LIBS) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(PAGES);
  try {
    const response = await fetch(request);
    // Only real pages are kept; a redirect to the login screen is not.
    if (response.ok && !response.redirected) cache.put(request, response.clone());
    return response;
  } catch (_) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const home = await cache.match("/falcon/index.html") || await cache.match("/falcon/");
      if (home) return home;
    }
    return new Response("Falcon is offline and this page was not saved yet.", { status: 503, headers: { "Content-Type": "text/plain" } });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(LIBS);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") cache.put(request, response.clone());
  return response;
}

async function receiveShare(event) {
  const form = await event.request.formData();
  const file = form.getAll("file").find((f) => f && typeof f === "object" && f.size) || form.get("file");
  if (file && typeof file === "object") {
    const cache = await caches.open("falcon-share");
    await cache.put("/falcon/__shared", new Response(file, {
      headers: { "Content-Type": file.type || "application/pdf", "X-File-Name": encodeURIComponent(file.name || "safe-sheet.pdf") },
    }));
  }
  return Response.redirect("/falcon/?shared=1#safe", 303);
}

// The first time the app opens, its files load before this worker is in charge;
// the page then asks for them to be saved so the next start works offline.
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "warm" || !Array.isArray(data.urls)) return;
  event.waitUntil((async () => {
    for (const u of data.urls) {
      try {
        const url = new URL(u, location.origin);
        const own = url.origin === location.origin && url.pathname.startsWith("/falcon/");
        const lib = ["cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname);
        if (!own && !lib) continue;
        const cache = await caches.open(own ? PAGES : LIBS);
        if (await cache.match(url.href, { ignoreSearch: own })) continue;
        const response = await fetch(url.href, own ? { credentials: "same-origin" } : { mode: "no-cors" });
        if ((response.ok && !response.redirected) || response.type === "opaque") await cache.put(url.href, response);
      } catch (_) {}
    }
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin === location.origin && url.pathname === "/falcon/share" && request.method === "POST") {
    event.respondWith(receiveShare(event));
    return;
  }
  if (request.method !== "GET") return;
  if (url.origin === location.origin) {
    if (url.pathname.startsWith("/api/")) return; // the app handles offline data itself
    if (url.pathname.startsWith("/falcon/")) {
      if (request.mode === "navigate" && url.pathname.endsWith("/index.html")) {
        event.respondWith(networkFirst(new Request("/falcon/", { credentials: "same-origin" })));
        return;
      }
      event.respondWith(networkFirst(request));
    }
    return;
  }
  // The PDF reader and fonts come from public CDNs; keep a copy for offline use.
  if (url.hostname === "cdnjs.cloudflare.com" || url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    event.respondWith(cacheFirst(request));
  }
});
