import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyUpdate, createFileFalconStore, createUpstashFalconStore, isDocPath } from "../src/falcon-store.js";
import { createFalcon, injectShell, validateBundle } from "../src/falcon.js";
import { createServer, createSessionToken } from "../src/server.js";
import { readExport } from "../scripts/falcon-bundle.mjs";
import "../falcon-shell/safe-sheet.js";

const SafeSheet = globalThis.FalconSafeSheet;
const SECRET = "session-secret";
const quietLog = { warn() {}, error() {} };

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "falcon-"));
}

test("document paths need an even number of parts", () => {
  assert.equal(isDocPath("cash/chq01"), true);
  assert.equal(isDocPath("meta/settings"), true);
  assert.equal(isDocPath("cash"), false);
  assert.equal(isDocPath("cash/chq01/x"), false);
  assert.equal(isDocPath("../etc/passwd"), false);
});

test("update sets nested fields with dotted keys, like the Claude database", () => {
  assert.deepEqual(applyUpdate({ a: 1, b: { c: 2 } }, { "b.d": 3, a: 5 }), { a: 5, b: { c: 2, d: 3 } });
});

test("file store reports changes and deletions since a revision", async () => {
  const store = createFileFalconStore(await tempDir());
  await store.replaceAll([{ path: "cash/a", data: { amount: 10 } }, { path: "meta/settings", data: { x: 1 } }]);
  const all = await store.changesSince(0);
  assert.equal(all.docs.length, 2);
  const w = await store.write([
    { op: "update", path: "cash/a", data: { amount: 12.5 } },
    { op: "delete", path: "meta/settings" },
    { op: "set", path: "safe/s1", data: { outAmt: 5 } },
  ]);
  const changes = await store.changesSince(all.rev);
  assert.equal(changes.rev, w.rev);
  assert.deepEqual(Object.fromEntries(changes.docs.map((d) => [d.path, d.data])), {
    "cash/a": { amount: 12.5 },
    "meta/settings": null,
    "safe/s1": { outAmt: 5 },
  });
  // A fresh device never sees deleted documents.
  assert.deepEqual((await store.changesSince(0)).docs.map((d) => d.path).sort(), ["cash/a", "safe/s1"]);
  await assert.rejects(store.write([{ op: "update", path: "cash/missing", data: {} }]), /No document/);
});

test("an import starts a new epoch so every phone reloads", async () => {
  const store = createFileFalconStore(await tempDir());
  const first = await store.replaceAll([{ path: "cash/a", data: { v: 1 } }]);
  const second = await store.replaceAll([{ path: "cash/b", data: { v: 2 } }]);
  assert.notEqual(first.epoch, second.epoch);
  assert.deepEqual((await store.changesSince(0)).docs.map((d) => d.path), ["cash/b"]);
});

test("Upstash store writes documents and their revision log in one pipeline", async () => {
  const sent = [];
  const redis = { "falcon:epoch": "e1", "falcon:rev": "4" };
  const fakeFetch = async (url, init) => {
    const commands = JSON.parse(init.body);
    sent.push(...commands);
    const results = commands.map(([cmd, key, ...rest]) => {
      if (cmd === "GET") return { result: redis[key] ?? null };
      if (cmd === "INCRBY") { redis[key] = String(Number(redis[key] ?? 0) + Number(rest[0])); return { result: Number(redis[key]) }; }
      if (cmd === "HMGET") return { result: rest.map(() => null) };
      return { result: "OK" };
    });
    return { ok: true, json: async () => results };
  };
  const store = createUpstashFalconStore({ url: "https://redis.example", token: "t" }, fakeFetch);
  const r = await store.write([{ op: "set", path: "cash/a", data: { amount: 1 } }]);
  assert.equal(r.rev, 5);
  assert.ok(sent.some(([cmd, key, field]) => cmd === "HSET" && key === "falcon:docs" && field === "cash/a"));
  assert.ok(sent.some(([cmd, key, score, member]) => cmd === "ZADD" && key === "falcon:log" && score === 5 && member === "cash/a"));
});

test("the shell is put first in <head> so the page finds window.claude", () => {
  const html = injectShell("<html><head><title>x</title></head><body></body></html>");
  assert.match(html, /<head><meta name="theme-color"[^]*<script src="\/falcon\/shell\.js"><\/script><title>/);
});

test("bundles are checked before anything is stored", () => {
  assert.throws(() => validateBundle({ app: { files: {} } }), /no index\.html/);
  assert.throws(() => validateBundle({ app: { files: { "index.html": "x", "../x.js": "y" } } }), /Bad file/);
  const ok = validateBundle({ app: { version: "v20", files: { "index.html": "<html>", "apps/a.js": "1" } } });
  assert.equal(ok.app.files["apps/a.js"].type, "text/javascript; charset=utf-8");
});

test("readExport keeps only document lines", () => {
  const text = 'notice line\n{"notice":"n","data":{"a":1},"id":"x1","version":1}\n{"id":"x2","data":{"b":2}}\nnot json {';
  assert.deepEqual(readExport(text), [{ id: "x1", data: { a: 1 } }, { id: "x2", data: { b: 2 } }]);
});

async function startFalcon(options = {}) {
  const falcon = createFalcon({ store: createFileFalconStore(await tempDir()), client: options.client ?? null, model: "claude-opus-5-5", aiEnabled: !!options.ai, durable: true });
  const server = createServer({ password: "pw", sessionSecret: SECRET, log: quietLog, falcon, assistant: {}, store: {} });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = `session=${createSessionToken(SECRET)}`;
  return { server, base, cookie };
}

test("Falcon pages and data stay behind the login", async () => {
  const { server, base, cookie } = await startFalcon();
  try {
    let r = await fetch(`${base}/falcon/`, { redirect: "manual" });
    assert.equal(r.status, 302);
    assert.match(r.headers.get("location"), /^\/falcon\/login\.html/);
    assert.equal((await fetch(`${base}/falcon/manifest.webmanifest`)).status, 200);
    assert.equal((await fetch(`${base}/falcon/shell.js`)).status, 401);
    assert.equal((await fetch(`${base}/api/falcon/sync`)).status, 401);
    assert.equal((await fetch(`${base}/api/falcon/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);

    // Logged in, with no app uploaded yet, the owner is sent to setup.
    r = await fetch(`${base}/falcon/`, { redirect: "manual", headers: { cookie } });
    assert.equal(r.headers.get("location"), "/falcon/setup.html");

    const bundle = { app: { version: "v20", files: { "index.html": "<html><head></head><body>Falcon</body></html>", "i18n.js": "1" } }, docs: [{ path: "cash/a", data: { amount: 5 } }] };
    r = await fetch(`${base}/api/falcon/import`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(bundle) });
    assert.equal(r.status, 200);

    r = await fetch(`${base}/falcon/`, { headers: { cookie } });
    const html = await r.text();
    assert.match(html, /\/falcon\/shell\.js/);
    assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.equal((await fetch(`${base}/falcon/../src/server.js`, { headers: { cookie } })).status, 404);

    r = await fetch(`${base}/api/falcon/write`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ ops: [{ op: "update", path: "cash/a", data: { amount: 7 } }] }) });
    assert.equal(r.status, 200);
    const sync = await (await fetch(`${base}/api/falcon/sync?since=0`, { headers: { cookie } })).json();
    assert.deepEqual(sync.docs.map((d) => d.data), [{ amount: 7 }]);
  } finally {
    server.close();
  }
});

test("asking Claude is off unless switched on, so the app stays free", async () => {
  const { server, base, cookie } = await startFalcon();
  try {
    const r = await fetch(`${base}/api/falcon/sample`, { method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
    assert.equal(r.status, 503);
    assert.equal((await r.json()).code, "not_granted");
    assert.equal((await (await fetch(`${base}/api/falcon/info`, { headers: { cookie } })).json()).ai, false);
  } finally {
    server.close();
  }
});

test("sessions close to expiry are renewed when the app syncs", async () => {
  const { server, base } = await startFalcon();
  try {
    const old = `session=${createSessionToken(SECRET, Date.now() - 25 * 24 * 60 * 60 * 1000)}`;
    const r = await fetch(`${base}/api/falcon/sync`, { headers: { cookie: old } });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("set-cookie") ?? "", /^session=/);
  } finally {
    server.close();
  }
});

// A made-up safe sheet laid out like the real one (Excel saved as PDF): text items with positions.
function sheetItems() {
  const it = (str, x, y) => ({ str, x, y, page: 1 });
  return [
    it("02/12/2026", 188, 527),
    it("التاريخ", 750, 508), it("الصرف", 712, 509), it("استلام", 681, 508), it("الـــبـــــيــــان", 476, 506),
    it("وارد أ", 307, 509), it("صرف أ", 265, 509), it("استلام النقدية", 205, 508), it("صرف النقدية", 159, 508), it("رصــيــد", 115, 507),
    it("رصيد اول اليوم", 480, 493), it("1,000.00", 113, 492), it("99999.99", 60, 491),
    it("٣", 774, 481), it("ديسمبر", 754, 481), it("٢٠٢٦", 742, 481), it("7500", 711, 481),
    it("٥", 645, 481), it("رسوم انستا", 616, 481), it("+", 610, 481), it("1٠٠", 601, 481), it("انتقالات ا", 457, 481), it("/", 454, 481), it("سامي", 444, 481),
    it("105.00", 168, 481), it("895.00", 113, 481),
    it("٣", 774, 470), it("ديسمبر", 754, 470), it("٢٠٢٦", 742, 470), it("1500", 683, 470),
    it("200", 526, 470), it("رد عهده كريم سعيد", 476, 470), it("200.00", 218, 470), it("1,095.00", 113, 470),
    it("1,095.00", 113, 446),
    it("رصـيـد اخــر الـــيــوم", 189, 237), it("1,095.00", 111, 237),
    it("( - )", 263, 222), it("انستا", 196, 223), it("95", 123, 223),
    it("( = )", 262, 164), it("رصيد الخزينة فعلى", 167, 164), it("1,000", 117, 164),
  ];
}

test("the free reader splits vouchers into lines and checks the balances", () => {
  const r = SafeSheet.parse(sheetItems());
  assert.equal(r.date, "2026-12-03");
  assert.equal(r.opening, 1000);
  assert.equal(r.closing, 1095);
  assert.equal(r.inSafe, 1000);
  assert.deepEqual(r.holdings, [{ name: "انستا", amount: 95 }]);
  assert.deepEqual(r.items, [
    { voucher: "7500", desc: "رسوم انستا", person: "", category: "Bank & transfer fees", in: 0, out: 5 },
    { voucher: "7500", desc: "انتقالات ا/سامي", person: "أ/ سامي", category: "Travel & transport", in: 0, out: 100 },
    { voucher: "1500", desc: "رد عهده كريم سعيد", person: "كريم سعيد", category: "Custody (عهدة)", in: 200, out: 0 },
  ]);
  assert.deepEqual(r.doubts, ["The sheet's heading says 2026-12-02 but its lines are dated 2026-12-03; used 2026-12-03."]);
});

test("the free reader flags a voucher whose items don't add up", () => {
  const items = sheetItems().map((i) => (i.str === "1٠٠" ? { ...i, str: "90" } : i));
  const r = SafeSheet.parse(items);
  assert.equal(r.items.filter((x) => x.voucher === "7500").length, 1);
  assert.ok(r.doubts.some((d) => /7500/.test(d)));
});

test("the free reader refuses a PDF that is not the safe sheet", () => {
  assert.throws(() => SafeSheet.parse([{ str: "Invoice", x: 10, y: 10, page: 1 }]), /حركة الخزينة/);
});

test("sheet dates can come from the file name", () => {
  assert.equal(SafeSheet.dateFromName("حركه خزينه 3 ديسمبر 2026.pdf"), "2026-12-03");
  assert.equal(SafeSheet.dateFromName("2 december safe.pdf").slice(5), "12-02");
});
