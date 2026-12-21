// Turns a Falcon bundle (scripts/falcon-bundle.mjs) into one SQL file for a D1 import,
// so a fresh data copy can be loaded without the setup page:
//   node bundle-to-sql.mjs falcon-bundle.json falcon.sql
import fs from "node:fs";
import crypto from "node:crypto";
const b = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const q = (s) => s === null ? "NULL" : "'" + String(s).replace(/'/g, "''") + "'";
const out = [];
out.push("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);");
out.push("CREATE TABLE IF NOT EXISTS docs (epoch TEXT NOT NULL, path TEXT NOT NULL, data TEXT, rev INTEGER NOT NULL, PRIMARY KEY (epoch, path));");
out.push("CREATE INDEX IF NOT EXISTS docs_rev ON docs (epoch, rev);");
out.push("CREATE TABLE IF NOT EXISTS files (app TEXT NOT NULL, path TEXT NOT NULL, n INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (app, path, n));");
out.push("CREATE TABLE IF NOT EXISTS failed_logins (t INTEGER NOT NULL);");
const id = crypto.randomBytes(6).toString("hex"), epoch = crypto.randomBytes(6).toString("hex");
out.push("DELETE FROM files;", "DELETE FROM docs;");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json" };
const files = {};
const CH = 60000; // characters; keeps each statement well under D1's 100 KB limit
for (const [p, body] of Object.entries(b.app.files)) {
  const ext = p.match(/\.[^./]+$/)?.[0] ?? "";
  files[p] = { type: TYPES[ext] ?? "application/octet-stream" };
  // split on characters but keep each piece's UTF-8 size small (Arabic is 2 bytes a character)
  let n = 0;
  for (let i = 0; i < body.length;) {
    let j = Math.min(body.length, i + CH);
    while (Buffer.byteLength(body.slice(i, j)) > 90000) j = i + Math.floor((j - i) * 0.8);
    out.push(`INSERT INTO files (app, path, n, body) VALUES (${q(id)}, ${q(p)}, ${n++}, ${q(body.slice(i, j))});`);
    i = j;
  }
}
for (const d of b.docs) {
  const t = JSON.stringify(d.data);
  if (Buffer.byteLength(t) > 95000) throw new Error("doc too big for one statement: " + d.path);
  out.push(`INSERT INTO docs (epoch, path, data, rev) VALUES (${q(epoch)}, ${q(d.path)}, ${q(t)}, 1);`);
}
const meta = { id, version: b.app.version, uploaded: new Date().toISOString(), files };
out.push(`INSERT INTO meta (k, v) VALUES ('app', ${q(JSON.stringify(meta))}) ON CONFLICT(k) DO UPDATE SET v = excluded.v;`);
out.push(`INSERT INTO meta (k, v) VALUES ('epoch', ${q(epoch)}) ON CONFLICT(k) DO UPDATE SET v = excluded.v;`);
out.push(`INSERT INTO meta (k, v) VALUES ('rev', '1') ON CONFLICT(k) DO UPDATE SET v = '1';`);
fs.writeFileSync(process.argv[3], out.join("\n") + "\n");
console.log(out.length, "statements", Math.max(...out.map((s) => Buffer.byteLength(s))), "max bytes");
