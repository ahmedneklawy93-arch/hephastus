/* Falcon Enterprise app shell.
 *
 * The Falcon pages were written for Claude, where `window.claude.use(name)`
 * gives them a database, downloads, "ask Claude" and so on. This file gives
 * them the same calls when the pages run as their own app at /falcon/:
 *
 *   db         documents kept on the Falcon server, with a full copy on this
 *              device so the app opens and works without internet; changes
 *              made offline are sent when the connection comes back
 *   user       the logged-in owner (may write)
 *   downloads  saves files through the browser
 *   sample     "ask Claude" through the server, only if switched on there
 *   assets, mcp  not available here (the pages already say so)
 *
 * It also shows a splash while starting, a small offline / syncing badge, and
 * registers the service worker that lets the app open with no connection.
 */
(function () {
  "use strict";
  if (window.claude && window.claude.__falconShell) return;

  const API = "/api/falcon";
  const POLL_MS = 15000;
  const IDB_NAME = "falcon-app";

  /* ---------- small helpers ---------- */
  const clone = (v) => (v == null ? v : structuredClone(v));
  const randomId = () => {
    const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    return Array.from(bytes, (b) => abc[b % abc.length]).join("");
  };
  const parentOf = (path) => path.split("/").slice(0, -1).join("/");
  const lastOf = (path) => path.split("/").pop();
  const segs = (p) => String(p).split("/").filter(Boolean);

  function applyUpdate(current, patch) {
    const out = clone(current) || {};
    for (const [key, value] of Object.entries(patch || {})) {
      const parts = key.split(".");
      let node = out;
      for (const part of parts.slice(0, -1)) {
        if (node[part] === null || typeof node[part] !== "object" || Array.isArray(node[part])) node[part] = {};
        node = node[part];
      }
      node[parts[parts.length - 1]] = value;
    }
    return out;
  }

  /* ---------- IndexedDB: the copy of the data kept on this device ---------- */
  let idbPromise = null;
  function idb() {
    if (!idbPromise) {
      idbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore("kv");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }).catch(() => null);
    }
    return idbPromise;
  }
  async function idbGet(key) {
    const d = await idb();
    if (!d) return undefined;
    return new Promise((resolve) => {
      const r = d.transaction("kv").objectStore("kv").get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(undefined);
    });
  }
  async function idbSet(key, value) {
    const d = await idb();
    if (!d) return;
    return new Promise((resolve) => {
      const t = d.transaction("kv", "readwrite");
      t.objectStore("kv").put(value, key);
      t.oncomplete = t.onerror = t.onabort = () => resolve();
    });
  }

  /* ---------- status badge and splash ---------- */
  const status = { online: navigator.onLine, pending: 0, error: "", lastSync: 0 };
  let badge = null;
  function paintBadge() {
    if (!document.body) return;
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "falcon-shell-badge";
      badge.setAttribute("role", "status");
      badge.style.cssText = "position:fixed;z-index:2147483000;left:50%;transform:translateX(-50%);bottom:calc(10px + env(safe-area-inset-bottom,0px));font:600 12px/1.2 system-ui,sans-serif;padding:6px 12px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.2);pointer-events:none;max-width:90vw;text-align:center";
      document.body.appendChild(badge);
    }
    let text = "", bg = "#22267a";
    if (status.error) { text = status.error; bg = "#e3262f"; }
    else if (!status.online) { text = status.pending ? `Offline · ${status.pending} change${status.pending > 1 ? "s" : ""} waiting to send` : "Offline · showing saved data"; bg = "#d9a21b"; }
    else if (status.pending) { text = "Saving…"; }
    badge.textContent = text;
    badge.style.background = bg;
    badge.style.color = bg === "#d9a21b" ? "#1a1a1a" : "#fff";
    badge.hidden = !text;
  }

  function showSplash() {
    const s = document.createElement("div");
    s.id = "falcon-shell-splash";
    s.style.cssText = "position:fixed;inset:0;z-index:2147483001;background:#22267a;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;color:#fff;font:600 18px system-ui,sans-serif;transition:opacity .25s";
    s.innerHTML = '<img src="/falcon/icon.svg" alt="" width="96" height="96" style="border-radius:22px"><div style="letter-spacing:.04em">FALCON ENTERPRISE</div><div style="font-weight:400;font-size:13px;opacity:.75">Falcon Power Systems</div>';
    document.body.appendChild(s);
    const hide = () => { s.style.opacity = "0"; setTimeout(() => s.remove(), 300); };
    // Hidden once the data is ready, or after a few seconds whatever happens.
    readyPromise.then(() => setTimeout(hide, 150));
    setTimeout(hide, 4000);
  }

  /* ---------- the data mirror ---------- */
  const docs = new Map();   // path -> data
  let epoch = null, rev = 0;
  let outbox = [];          // [{op, path, data}] not yet accepted by the server
  let ready = false, readyResolve;
  const readyPromise = new Promise((r) => (readyResolve = r));
  let loadError = null;

  const collectionListeners = new Set(); // {path, query, next, error}
  const docListeners = new Set();        // {path, next, error}

  function makeDocSnap(path) {
    const has = docs.has(path);
    const data = docs.get(path);
    return {
      id: lastOf(path),
      ref: docRef(path),
      exists: has,
      data: () => (has ? clone(data) : undefined),
      get: (field) => (has && data ? data[field] : undefined),
    };
  }

  function queryDocs(colPath, q) {
    let list = [];
    for (const path of docs.keys()) if (parentOf(path) === colPath) list.push(path);
    list.sort();
    if (q) {
      for (const [field, op, value] of q.wheres) {
        list = list.filter((p) => {
          const v = (docs.get(p) || {})[field];
          switch (op) {
            case "==": return v === value;
            case "!=": return v !== value;
            case "<": return v < value;
            case "<=": return v <= value;
            case ">": return v > value;
            case ">=": return v >= value;
            case "in": return Array.isArray(value) && value.includes(v);
            case "not-in": return Array.isArray(value) && !value.includes(v);
            case "array-contains": return Array.isArray(v) && v.includes(value);
            default: return true;
          }
        });
      }
      if (q.order) {
        const [field, dir] = q.order;
        list.sort((a, b) => {
          const x = (docs.get(a) || {})[field], y = (docs.get(b) || {})[field];
          const c = x === y ? 0 : x == null ? -1 : y == null ? 1 : x < y ? -1 : 1;
          return dir === "desc" ? -c : c;
        });
      }
      if (q.lim != null) list = list.slice(0, q.lim);
    }
    return list;
  }

  function makeQuerySnap(colPath, q) {
    const list = queryDocs(colPath, q).map(makeDocSnap);
    return { docs: list, size: list.length, empty: list.length === 0, forEach: (fn) => list.forEach(fn) };
  }

  // Tells listeners about changed documents, at most once per animation frame.
  let dirty = new Set(), flushScheduled = false;
  function changed(paths) {
    paths.forEach((p) => dirty.add(p));
    if (flushScheduled || !ready) return;
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      const touched = dirty;
      dirty = new Set();
      const cols = new Set([...touched].map(parentOf));
      for (const l of docListeners) if (touched.has(l.path)) safeCall(l.next, makeDocSnap(l.path));
      for (const l of collectionListeners) if (cols.has(l.path)) safeCall(l.next, makeQuerySnap(l.path, l.query));
    });
  }
  function safeCall(fn, arg) {
    try { fn && fn(arg); } catch (e) { console.error(e); }
  }

  let saveTimer = 0;
  function persistSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      idbSet("mirror", { epoch, rev, docs: [...docs] });
    }, 800);
  }
  const persistOutbox = () => idbSet("outbox", outbox);

  function pendingPaths() {
    return new Set(outbox.map((o) => o.path));
  }

  function applyServer(list) {
    const waiting = pendingPaths();
    const touched = [];
    for (const d of list) {
      if (waiting.has(d.path)) continue; // our own unsent change wins until it is sent
      if (d.data === null) docs.delete(d.path); else docs.set(d.path, d.data);
      touched.push(d.path);
    }
    changed(touched);
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, { credentials: "same-origin", ...options });
    if (res.status === 401) {
      const e = new Error("logged_out");
      e.code = "logged_out";
      throw e;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(body.error || `HTTP ${res.status}`);
      e.code = body.code || (res.status === 429 ? "rate_limited" : "failed");
      e.status = res.status;
      throw e;
    }
    return body;
  }

  function loggedOut() {
    location.href = "/falcon/login.html?next=" + encodeURIComponent(location.pathname + location.hash);
  }

  // A server may send a long list in pages ("next" names the following page).
  async function fetchAll(since) {
    const first = await fetchJson(`${API}/sync?since=${since}`);
    let page = first;
    while (page.next) {
      page = await fetchJson(`${API}/sync?since=${since}&page=${encodeURIComponent(page.next)}`);
      if (page.epoch !== first.epoch) return fetchAll(since);
      first.docs.push(...page.docs);
    }
    return first;
  }

  let syncing = null;
  async function sync() {
    if (syncing) return syncing;
    syncing = (async () => {
      try {
        await sendOutbox();
        const r = await fetchAll(epoch ? rev : 0);
        if (epoch && r.epoch !== epoch) {
          // The data was replaced by an import: reload everything.
          const all = await fetchAll(0);
          const before = [...docs.keys()];
          docs.clear();
          outbox = [];
          persistOutbox();
          for (const d of all.docs) docs.set(d.path, d.data);
          epoch = all.epoch; rev = all.rev;
          changed([...before, ...docs.keys()]);
        } else {
          if (!epoch) docs.clear();
          epoch = r.epoch;
          applyServer(r.docs);
          rev = Math.max(rev, r.rev);
        }
        if (r.docs.length || !status.lastSync) persistSoon();
        status.online = true; status.error = ""; status.lastSync = Date.now();
      } catch (e) {
        if (e.code === "logged_out") { if (navigator.onLine) loggedOut(); return; }
        status.online = false;
        if (!ready && !docs.size) loadError = e;
      } finally {
        status.pending = outbox.length;
        paintBadge();
        syncing = null;
      }
    })();
    return syncing;
  }

  let sending = false;
  async function sendOutbox() {
    if (sending || !outbox.length) return;
    sending = true;
    try {
      while (outbox.length) {
        const batch = outbox.slice(0, 200);
        try {
          await fetchJson(`${API}/write`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ops: batch }),
          });
        } catch (e) {
          if (e.status && e.status < 500 && e.code !== "logged_out") {
            // The server refused these changes (for example an update to a document
            // deleted on another device). Drop them so the queue doesn't jam, and say so.
            outbox = outbox.slice(batch.length);
            persistOutbox();
            status.error = "A change could not be saved: " + e.message;
            setTimeout(() => { status.error = ""; paintBadge(); }, 8000);
            continue;
          }
          throw e;
        }
        // Our writes are already in the local copy; anything else that changed
        // meanwhile arrives with the sync that follows.
        outbox = outbox.slice(batch.length);
        persistOutbox();
      }
    } finally {
      sending = false;
      status.pending = outbox.length;
      paintBadge();
    }
  }

  function queue(op) {
    outbox.push(op);
    persistOutbox();
    status.pending = outbox.length;
    paintBadge();
    // Send soon, batching quick successive edits.
    clearTimeout(queue.t);
    queue.t = setTimeout(() => { sync(); }, 300);
  }

  async function boot() {
    const [mirror, savedOutbox] = await Promise.all([idbGet("mirror"), idbGet("outbox")]);
    if (Array.isArray(savedOutbox)) outbox = savedOutbox;
    if (mirror && mirror.epoch) {
      epoch = mirror.epoch; rev = mirror.rev || 0;
      for (const [p, d] of mirror.docs || []) docs.set(p, d);
      // Unsent offline changes stay on top of the saved copy.
      for (const op of outbox) localApply(op, true);
    }
    if (docs.size || !navigator.onLine) {
      ready = true;
      readyResolve();
      sync();
    } else {
      await sync();
      ready = true;
      readyResolve();
    }
    setInterval(() => { if (document.visibilityState === "visible") sync(); }, POLL_MS);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sync(); });
    addEventListener("online", () => { status.online = true; sync(); });
    addEventListener("offline", () => { status.online = false; paintBadge(); });
  }

  function localApply(op, quiet) {
    if (op.op === "set") docs.set(op.path, op.merge ? { ...(docs.get(op.path) || {}), ...op.data } : clone(op.data));
    else if (op.op === "update") docs.set(op.path, applyUpdate(docs.get(op.path), op.data));
    else if (op.op === "delete") docs.delete(op.path);
    if (!quiet) { changed([op.path]); persistSoon(); }
  }

  function write(op) {
    if (op.op === "update" && !docs.has(op.path)) {
      const e = new Error("No document to update: " + op.path);
      e.code = "not-found";
      return Promise.reject(e);
    }
    localApply(op);
    queue(op);
    return Promise.resolve();
  }

  /* ---------- the Firestore-like API the pages use ---------- */
  function docRef(path) {
    path = segs(path).join("/");
    if (segs(path).length % 2) throw new Error("A document path needs an even number of parts: " + path);
    return {
      id: lastOf(path),
      path,
      get parent() { return colRef(parentOf(path)); },
      collection: (sub) => colRef(path + "/" + sub),
      get: async () => { await readyPromise; return makeDocSnap(path); },
      set: (data, opts) => write({ op: "set", path, data: clone(data), merge: !!(opts && opts.merge) }),
      update: (data) => write({ op: "update", path, data: clone(data) }),
      delete: () => write({ op: "delete", path }),
      onSnapshot(next, error) {
        if (typeof next === "object" && next) { error = next.error; next = next.next; }
        const l = { path, next, error };
        docListeners.add(l);
        readyPromise.then(() => {
          if (!docListeners.has(l)) return;
          if (loadError && !docs.size) return safeCall(error, loadError);
          safeCall(next, makeDocSnap(path));
        });
        return () => docListeners.delete(l);
      },
    };
  }

  function colRef(path, query) {
    path = segs(path).join("/");
    const q = query || { wheres: [], order: null, lim: null };
    const ref = {
      id: lastOf(path),
      path,
      doc: (id) => docRef(path + "/" + (id || randomId())),
      add: async (data) => {
        const d = docRef(path + "/" + randomId());
        await d.set(data);
        return d;
      },
      where: (field, op, value) => colRef(path, { ...q, wheres: [...q.wheres, [field, op, value]] }),
      orderBy: (field, dir) => colRef(path, { ...q, order: [field, dir || "asc"] }),
      limit: (n) => colRef(path, { ...q, lim: n }),
      get: async () => { await readyPromise; return makeQuerySnap(path, q); },
      onSnapshot(next, error) {
        if (typeof next === "object" && next) { error = next.error; next = next.next; }
        const l = { path, query: q, next, error };
        collectionListeners.add(l);
        readyPromise.then(() => {
          if (!collectionListeners.has(l)) return;
          if (loadError && !docs.size) return safeCall(error, loadError);
          safeCall(next, makeQuerySnap(path, q));
        });
        return () => collectionListeners.delete(l);
      },
    };
    return ref;
  }

  const dbNS = Object.freeze({
    collection: (p) => colRef(p),
    doc: (p) => docRef(p),
  });

  /* ---------- downloads ---------- */
  const downloadsNS = Object.freeze({
    async save({ filename, data, mimeType, contentType } = {}) {
      const type = mimeType || contentType || (/\.csv$/i.test(filename || "") ? "text/csv" : /\.json$/i.test(filename || "") ? "application/json" : /\.ics$/i.test(filename || "") ? "text/calendar" : "text/plain");
      const blob = data instanceof Blob ? data : new Blob([data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data : String(data ?? "")], { type: type + ";charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename || "falcon-download.txt";
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return { ok: true };
    },
  });

  /* ---------- user ---------- */
  const userNS = Object.freeze({
    id: async () => "owner",
    name: async () => "Owner",
    displayName: "Owner",
    can: () => true,
  });

  /* ---------- ask Claude (only when the server has it switched on) ---------- */
  async function blobToImageBlock(blob) {
    // Phone photos can be huge: shrink to at most 2000 px on the long side.
    let bitmap;
    try { bitmap = await createImageBitmap(blob); } catch (_) { bitmap = null; }
    let outBlob = blob;
    if (bitmap) {
      const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
      if (scale < 1 || blob.size > 3.5e6) {
        const c = document.createElement("canvas");
        c.width = Math.round(bitmap.width * scale); c.height = Math.round(bitmap.height * scale);
        c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
        outBlob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
      }
    }
    const b64 = await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(",")[1]);
      fr.readAsDataURL(outBlob);
    });
    const mt = /^image\/(png|jpeg|gif|webp)$/.test(outBlob.type) ? outBlob.type : "image/jpeg";
    return { type: "image", source: { type: "base64", media_type: mt, data: b64 } };
  }

  function textOf(content) {
    return (content || []).filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  }

  async function callSample(body, signal) {
    return fetchJson(`${API}/sample`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }).catch((e) => {
      if (e.code === "logged_out") loggedOut();
      if (e.name === "AbortError") e.code = "aborted";
      throw e;
    });
  }

  async function sampleFn(messages, opts = {}) {
    const tools = Array.isArray(opts.tools) ? opts.tools : [];
    const msgs = messages.map((m) => ({ role: m.role, content: m.content }));
    const wire = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema || t.input_schema || { type: "object", properties: {} } }));
    for (let step = 0; step < 8; step++) {
      const r = await callSample({ messages: msgs, tools: wire, system: opts.system }, opts.signal);
      if (r.stop_reason === "tool_use") {
        msgs.push({ role: "assistant", content: r.content });
        const results = [];
        for (const b of r.content) {
          if (b.type !== "tool_use") continue;
          const tool = tools.find((t) => t.name === b.name);
          let out, isError = false;
          try { out = tool ? await tool.execute(b.input || {}) : { error: "Unknown tool" }; }
          catch (e) { out = { error: String(e && e.message || e) }; isError = true; }
          results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out ?? null), is_error: isError });
        }
        msgs.push({ role: "user", content: results });
        continue;
      }
      const text = textOf(r.content);
      if (opts.onText) safeCall(opts.onText, { text });
      return { text, content: r.content, stopReason: r.stop_reason };
    }
    const e = new Error("Too many steps"); e.code = "failed"; throw e;
  }

  sampleFn.text = async (prompt, opts = {}) => (await sampleFn([{ role: "user", content: String(prompt) }], opts)).text;
  sampleFn.json = async (prompt, opts = {}) => {
    const blocks = [];
    for (const img of opts.images || []) {
      if (img instanceof Blob) blocks.push(await blobToImageBlock(img));
    }
    blocks.push({ type: "text", text: String(prompt) });
    const r = await callSample({ messages: [{ role: "user", content: blocks }], json: true, system: opts.system }, opts.signal);
    const text = textOf(r.content);
    const m = text.match(/[\[{][\s\S]*[\]}]/);
    try { return JSON.parse(m ? m[0] : text); }
    catch (_) { const e = new Error("Claude's answer was not valid JSON"); e.code = "failed"; e.text = text; throw e; }
  };
  Object.freeze(sampleFn);

  /* ---------- free safe-sheet reading (no Claude needed) ----------
   * Without Claude, "sample" still reads the daily safe sheet: the PDF carries
   * real text, so safe-sheet.js reads it by column. The page hands Claude only
   * pictures of the pages, so the shell keeps hold of the file the owner picked. */
  let lastSheetFile = null;
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t && t.files && t.files[0] && (t.id === "sheetFile" || t.id === "up_files" || t.type === "file")) lastSheetFile = t.files[0];
  }, true);
  document.addEventListener("drop", (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) lastSheetFile = f;
  }, true);
  function wrapReadSheet() {
    if (typeof window.readSheet !== "function" || window.readSheet.__falcon) return;
    const orig = window.readSheet;
    const wrapped = function (file) { if (file instanceof Blob) lastSheetFile = file; return orig.apply(this, arguments); };
    wrapped.__falcon = true;
    try { window.readSheet = wrapped; } catch (_) {}
  }
  addEventListener("load", wrapReadSheet);

  const SAFE_PROMPT = /حركة الخزينة/;
  async function readSafeSheetLocally() {
    const f = lastSheetFile;
    const isPdf = f && (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name || ""));
    if (!isPdf) {
      const e = new Error("photo");
      e.code = "failed";
      e.text = "The free phone app reads the PDF of the safe sheet, not photos. Choose the PDF from WhatsApp.";
      throw e;
    }
    if (!window.FalconSafeSheet || !window.pdfjsLib) {
      const e = new Error("reader"); e.code = "failed"; e.text = "The PDF reader is not loaded. Connect to the internet once and try again."; throw e;
    }
    const r = await window.FalconSafeSheet.fromPdf(window.pdfjsLib, await f.arrayBuffer(), { fallbackDate: window.FalconSafeSheet.dateFromName(f.name) });
    if (!r.doubts.length) r.doubts = [];
    r.doubts.unshift("Read by the free sheet reader, not by Claude. Check the lines before importing.");
    return r;
  }

  const localSample = async () => {
    const e = new Error("off");
    e.code = "failed";
    e.text = "Asking Claude is not part of the free phone app. Open Falcon Enterprise in Claude to ask questions.";
    throw e;
  };
  localSample.text = localSample;
  localSample.json = async (prompt) => {
    if (SAFE_PROMPT.test(String(prompt))) {
      try { return await readSafeSheetLocally(); }
      catch (err) {
        if (err.code) throw err;
        const e = new Error(err.message); e.code = "failed"; e.text = err.message; throw e;
      }
    }
    return localSample();
  };
  Object.freeze(localSample);

  /* ---------- sheets shared from WhatsApp (Android: Share > Falcon) ---------- */
  async function pickUpSharedSheet() {
    if (!/[?&]shared=1/.test(location.search) || !("caches" in window)) return;
    try {
      const cache = await caches.open("falcon-share");
      const res = await cache.match("/falcon/__shared");
      if (!res) return;
      await cache.delete("/falcon/__shared");
      const name = decodeURIComponent(res.headers.get("X-File-Name") || "safe-sheet.pdf");
      const file = new File([await res.blob()], name, { type: res.headers.get("Content-Type") || "application/pdf" });
      history.replaceState(null, "", "/falcon/#safe");
      await readyPromise;
      location.hash = "safe";
      const tryRead = (n) => {
        wrapReadSheet();
        if (typeof window.readSheet === "function" && document.getElementById("sheetForm")) { lastSheetFile = file; window.readSheet(file); }
        else if (n > 0) setTimeout(() => tryRead(n - 1), 300);
      };
      setTimeout(() => tryRead(20), 200);
    } catch (_) {}
  }
  addEventListener("load", pickUpSharedSheet);

  let aiOn = null;
  async function aiEnabled() {
    if (aiOn === null) {
      try { aiOn = !!(await fetchJson(`${API}/info`)).ai; } catch (_) { aiOn = false; }
    }
    return aiOn;
  }

  /* ---------- window.claude ---------- */
  const namespaces = { db: dbNS, user: userNS, downloads: downloadsNS };
  let booted = null;
  window.claude = Object.freeze({
    __falconShell: true,
    async use(name) {
      if (name === "db") {
        booted = booted || boot();
        return dbNS;
      }
      if (name === "sample") return (await aiEnabled()) ? sampleFn : localSample;
      return namespaces[name] || null;
    },
  });

  /* ---------- start up ---------- */
  booted = boot();
  if ("serviceWorker" in navigator) {
    addEventListener("load", () => {
      navigator.serviceWorker.register("/falcon/sw.js", { scope: "/falcon/" }).catch(() => {});
      // Save this page and everything it loaded, so the next start works offline.
      navigator.serviceWorker.ready.then((reg) => {
        const urls = [location.origin + location.pathname, ...performance.getEntriesByType("resource").map((e) => e.name)];
        (reg.active || navigator.serviceWorker.controller)?.postMessage({ type: "warm", urls });
      }).catch(() => {});
    });
  }
  const onBody = () => { showSplash(); paintBadge(); };
  if (document.body) onBody(); else document.addEventListener("DOMContentLoaded", onBody);
})();
