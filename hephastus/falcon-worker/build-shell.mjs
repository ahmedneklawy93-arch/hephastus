// Packs ../falcon-shell into src/shell-files.js so the Worker is one script
// (no separate asset upload). Run before deploy; wrangler.toml does it for you.
import fs from "node:fs";
const dir = new URL("../falcon-shell/", import.meta.url);
const out = {};
// FALCON_SHELL_REMOTE=1 leaves the files out (the Worker reads them from SHELL_BASE).
if (!process.env.FALCON_SHELL_REMOTE) for (const name of fs.readdirSync(dir).sort()) {
  const buf = fs.readFileSync(new URL(name, dir));
  out[name] = name.endsWith(".png") ? { b64: buf.toString("base64") } : { text: buf.toString("utf8") };
}
fs.writeFileSync(new URL("./src/shell-files.js", import.meta.url),
  "// Made by build-shell.mjs from ../falcon-shell. Do not edit.\nexport default " + JSON.stringify(out) + ";\n");
