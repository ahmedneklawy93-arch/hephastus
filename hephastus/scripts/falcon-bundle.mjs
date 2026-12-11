#!/usr/bin/env node
// Makes a "Falcon bundle": one JSON file with the Falcon Enterprise pages and,
// optionally, its data, to upload at /falcon/setup.html.
//
//   node scripts/falcon-bundle.mjs --app <folder> [--data <folder>] [--version v20] --out falcon-bundle.json
//
// --app   a folder holding the Falcon Enterprise artifact's files (index.html, i18n.js, apps/...)
// --data  a folder of exports, one file per collection, named <collection>.jsonl, with one
//         {"id": ..., "data": {...}} object per line (lines that are not JSON are skipped).
//         A nested collection is named with "__" for "/", e.g. data__users__abc.jsonl.
//
// The bundle holds company data: never commit it to git (this repository is public).
import fs from "node:fs";
import path from "node:path";

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) out[argv[i].replace(/^--/, "")] = argv[i + 1];
  return out;
}

function walk(dir, base = dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full, base));
    else if (/\.(html|js|css|json|svg|txt)$/i.test(entry.name)) files.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return files;
}

export function readExport(text) {
  const docs = [];
  for (const line of text.split("\n")) {
    const start = line.indexOf("{");
    if (start < 0) continue;
    try {
      const row = JSON.parse(line.slice(start));
      if (row && row.id != null && row.data && typeof row.data === "object") docs.push({ id: String(row.id), data: row.data });
    } catch {
      // not a document line
    }
  }
  return docs;
}

export function buildBundle({ appDir, dataDir, version }) {
  const bundle = { made: new Date().toISOString() };
  if (appDir) {
    const files = {};
    for (const rel of walk(appDir)) files[rel] = fs.readFileSync(path.join(appDir, rel), "utf8");
    if (!files["index.html"]) throw new Error(`No index.html in ${appDir}`);
    bundle.app = { version: version || "", files };
  }
  if (dataDir) {
    bundle.docs = [];
    for (const name of fs.readdirSync(dataDir).filter((n) => n.endsWith(".jsonl")).sort()) {
      const collection = name.replace(/\.jsonl$/, "").split("__").join("/");
      for (const d of readExport(fs.readFileSync(path.join(dataDir, name), "utf8"))) {
        bundle.docs.push({ path: `${collection}/${d.id}`, data: d.data });
      }
    }
  }
  return bundle;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = args(process.argv.slice(2));
  if (!a.out || (!a.app && !a.data)) {
    console.error("Usage: node scripts/falcon-bundle.mjs --app <folder> [--data <folder>] [--version v20] --out falcon-bundle.json");
    process.exit(1);
  }
  const bundle = buildBundle({ appDir: a.app, dataDir: a.data, version: a.version });
  fs.writeFileSync(a.out, JSON.stringify(bundle));
  console.log(`Wrote ${a.out}: ${bundle.app ? Object.keys(bundle.app.files).length + " app files" : "no app"}, ${bundle.docs ? bundle.docs.length + " documents" : "no data"}.`);
}
