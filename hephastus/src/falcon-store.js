import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

// Storage for the Falcon Enterprise app when it runs as its own web app (PWA)
// instead of inside Claude.
//
// It holds two things, and neither ever goes into git:
// - the app's documents (the same collections the Claude page keeps: cash,
//   expenses, safe, meta/settings, ...), addressed by path like "cash/chq01";
// - the app's own files (index.html and its scripts), uploaded by the owner.
//
// Every write gets a revision number, so a phone that was offline can ask
// "what changed since revision N?" and catch up. Deleted documents are kept as
// empty markers so that question also reports deletions. An import replaces
// everything and starts a new "epoch", which tells every device to reload
// from scratch.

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

function newEpoch() {
  return crypto.randomBytes(6).toString("hex");
}

export function createFalconStore(config, fetchImpl = fetch) {
  return config.upstash ? createUpstashFalconStore(config.upstash, fetchImpl) : createFileFalconStore(config.dataDir);
}

// Applies write operations to a document map. Returns the documents that changed.
function applyOps(getDoc, ops) {
  const changed = new Map();
  for (const op of ops) {
    if (!isDocPath(op?.path)) throw Object.assign(new Error(`Bad document path: ${op?.path}`), { status: 400 });
    const current = changed.has(op.path) ? changed.get(op.path) : getDoc(op.path);
    if (op.op === "set") {
      if (!op.data || typeof op.data !== "object") throw Object.assign(new Error("set needs data"), { status: 400 });
      changed.set(op.path, op.merge ? { ...(current ?? {}), ...op.data } : op.data);
    } else if (op.op === "update") {
      if (current == null) throw Object.assign(new Error(`No document to update: ${op.path}`), { status: 404 });
      changed.set(op.path, applyUpdate(current, op.data));
    } else if (op.op === "delete") {
      changed.set(op.path, null);
    } else {
      throw Object.assign(new Error(`Unknown operation: ${op?.op}`), { status: 400 });
    }
  }
  return changed;
}

export function createFileFalconStore(dataDir) {
  const file = path.join(dataDir, "falcon.json");
  let state = null;

  async function load() {
    if (state) return state;
    try {
      state = JSON.parse(await fs.readFile(file, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      state = { epoch: newEpoch(), rev: 0, docs: {}, app: null };
    }
    return state;
  }

  async function save() {
    await fs.mkdir(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(state));
    await fs.rename(tmp, file);
  }

  return {
    kind: "file",
    async changesSince(since) {
      const s = await load();
      const docs = [];
      for (const [p, entry] of Object.entries(s.docs)) {
        if (entry.r > since && (since > 0 || entry.d !== null)) docs.push({ path: p, data: entry.d, rev: entry.r });
      }
      return { epoch: s.epoch, rev: s.rev, docs };
    },
    async write(ops) {
      const s = await load();
      const changed = applyOps((p) => s.docs[p]?.d ?? null, ops);
      const docs = [];
      for (const [p, data] of changed) {
        s.rev += 1;
        s.docs[p] = { d: data, r: s.rev };
        docs.push({ path: p, data, rev: s.rev });
      }
      await save();
      return { epoch: s.epoch, rev: s.rev, docs };
    },
    async replaceAll(docs) {
      const s = await load();
      s.epoch = newEpoch();
      s.rev = 1;
      s.docs = {};
      for (const { path: p, data } of docs) s.docs[p] = { d: data, r: 1 };
      await save();
      return { epoch: s.epoch, rev: s.rev, count: docs.length };
    },
    async getApp() {
      return (await load()).app;
    },
    async setApp(app) {
      await load();
      state.app = app;
      await save();
    },
  };
}

// Upstash Redis over REST (free plan). Keys:
//   falcon:epoch       current epoch id
//   falcon:rev         revision counter
//   falcon:docs        hash: path -> JSON {d: data or null, r: revision}
//   falcon:log         sorted set: path scored by its latest revision
//   falcon:app         JSON {version, files: {path: {type, chunks}}}
//   falcon:app:<n>     file content chunks (kept small for the free plan's request limit)
const CHUNK = 400 * 1024;

export function createUpstashFalconStore({ url, token }, fetchImpl = fetch) {
  async function pipeline(commands) {
    if (!commands.length) return [];
    const response = await fetchImpl(`${url.replace(/\/$/, "")}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(commands),
    });
    const body = await response.json();
    if (!response.ok || !Array.isArray(body)) throw new Error(`Upstash error: ${body?.error ?? response.status}`);
    const failed = body.find((r) => r.error);
    if (failed) throw new Error(`Upstash error: ${failed.error}`);
    return body.map((r) => r.result);
  }

  // Splits a list of commands into requests that stay under the size limit.
  async function batched(commands) {
    let batch = [];
    let size = 0;
    for (const command of commands) {
      const length = JSON.stringify(command).length;
      if (batch.length && size + length > CHUNK) {
        await pipeline(batch);
        batch = [];
        size = 0;
      }
      batch.push(command);
      size += length;
    }
    await pipeline(batch);
  }

  async function epochAndRev() {
    let [epoch, rev] = await pipeline([["GET", "falcon:epoch"], ["GET", "falcon:rev"]]);
    if (!epoch) {
      epoch = newEpoch();
      await pipeline([["SET", "falcon:epoch", epoch, "NX"]]);
      [epoch] = await pipeline([["GET", "falcon:epoch"]]);
    }
    return { epoch, rev: Number(rev ?? 0) };
  }

  async function readDocs(paths) {
    const out = new Map();
    for (let i = 0; i < paths.length; i += 200) {
      const slice = paths.slice(i, i + 200);
      const [values] = await pipeline([["HMGET", "falcon:docs", ...slice]]);
      slice.forEach((p, j) => out.set(p, values[j] == null ? null : JSON.parse(values[j])));
    }
    return out;
  }

  return {
    kind: "upstash",
    async changesSince(since) {
      const { epoch, rev } = await epochAndRev();
      if (since >= rev) return { epoch, rev, docs: [] };
      const [paths] = await pipeline([["ZRANGEBYSCORE", "falcon:log", `(${since}`, "+inf"]]);
      const entries = await readDocs(paths);
      const docs = [];
      for (const [p, entry] of entries) {
        if (!entry) continue;
        if (since > 0 || entry.d !== null) docs.push({ path: p, data: entry.d, rev: entry.r });
      }
      return { epoch, rev, docs };
    },
    async write(ops) {
      const paths = [...new Set(ops.map((op) => op?.path).filter(isDocPath))];
      const current = await readDocs(paths);
      const changed = applyOps((p) => current.get(p)?.d ?? null, ops);
      const [rev] = await pipeline([["INCRBY", "falcon:rev", changed.size]]);
      const { epoch } = await epochAndRev();
      let r = rev - changed.size;
      const docs = [];
      const commands = [];
      for (const [p, data] of changed) {
        r += 1;
        commands.push(["HSET", "falcon:docs", p, JSON.stringify({ d: data, r })], ["ZADD", "falcon:log", r, p]);
        docs.push({ path: p, data, rev: r });
      }
      await batched(commands);
      return { epoch, rev, docs };
    },
    async replaceAll(docs) {
      const epoch = newEpoch();
      await pipeline([["DEL", "falcon:docs", "falcon:log"]]);
      const commands = [];
      for (const { path: p, data } of docs) {
        commands.push(["HSET", "falcon:docs", p, JSON.stringify({ d: data, r: 1 })], ["ZADD", "falcon:log", 1, p]);
      }
      await batched(commands);
      await pipeline([["SET", "falcon:rev", 1], ["SET", "falcon:epoch", epoch]]);
      return { epoch, rev: 1, count: docs.length };
    },
    async getApp() {
      const [raw] = await pipeline([["GET", "falcon:app"]]);
      if (!raw) return null;
      const meta = JSON.parse(raw);
      const files = {};
      for (const [p, info] of Object.entries(meta.files)) {
        const keys = Array.from({ length: info.chunks }, (_, i) => `falcon:app:${info.id}:${i}`);
        const parts = keys.length ? await pipeline(keys.map((k) => ["GET", k])) : [];
        files[p] = { type: info.type, body: parts.join("") };
      }
      return { ...meta, files };
    },
    async setApp(app) {
      const [old] = await pipeline([["GET", "falcon:app"]]);
      const meta = { ...app, files: {} };
      const commands = [];
      for (const [p, file] of Object.entries(app.files)) {
        const id = crypto.randomBytes(5).toString("hex");
        const chunks = Math.ceil(file.body.length / CHUNK);
        for (let i = 0; i < chunks; i++) commands.push(["SET", `falcon:app:${id}:${i}`, file.body.slice(i * CHUNK, (i + 1) * CHUNK)]);
        meta.files[p] = { type: file.type, id, chunks };
      }
      await batched(commands);
      await pipeline([["SET", "falcon:app", JSON.stringify(meta)]]);
      if (old) {
        const stale = [];
        for (const info of Object.values(JSON.parse(old).files)) {
          for (let i = 0; i < info.chunks; i++) stale.push(`falcon:app:${info.id}:${i}`);
        }
        if (stale.length) await batched(stale.map((k) => ["DEL", k]));
      }
    },
  };
}
