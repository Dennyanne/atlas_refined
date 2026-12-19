#!/usr/bin/env node
// Live atlas: serves <repo>/.atlas on this machine only, rebuilds the atlas a moment after files in the repo change,
// and tells open pages to reload (they keep the boxes you had open and where you were looking).
//   node serve.mjs <repo> [--port 4747] [--no-open] [--no-build]
// --no-build only reloads pages when something else (the turn hook, /atlas) rebuilds the page.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const repo = path.resolve(args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--port") || ".");
const dir = path.join(repo, ".atlas"), model = path.join(dir, "model.json"), page = path.join(dir, "atlas.html");
const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "build.mjs");
const autoBuild = !args.includes("--no-build");
if (!fs.existsSync(model)) { console.error(`No atlas here: ${model} is missing. Run /atlas first.`); process.exit(1); }

// Changes under these never touch the map (or are the map's own output).
const SKIP = new Set([".git", ".atlas", "node_modules", "dist", "build", "target", "out", ".next", ".nuxt", ".svelte-kit",
  ".gradle", ".idea", ".vscode", "coverage", "__pycache__", ".venv", "venv", ".turbo", ".cache", "vendor"]);
const ignored = (rel) => !rel || rel.split(/[\\/]/).some((s) => SKIP.has(s) || s.endsWith("~") || s === ".DS_Store") || /\.(swp|swx|tmp)$/.test(rel);

// Pages listening for changes (server-sent events).
const clients = new Set();
const tell = (event, data = "") => { for (const res of clients) res.write(`event: ${event}\ndata: ${data}\n\n`); };

// Rebuilds: one at a time; changes during a build queue exactly one more.
let building = false, again = false, timer = null;
function rebuild() {
  if (building) { again = true; return; }
  building = true; again = false; tell("building");
  const t0 = Date.now();
  const p = spawn(process.execPath, [build, model], { cwd: repo, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, ATLAS_HOOK: "1" } });
  let err = ""; p.stderr.on("data", (d) => (err += d));
  p.on("close", (code) => {
    building = false;
    if (code) { console.error(`rebuild failed:\n${err.trim().split("\n").slice(-5).join("\n")}`); tell("failed"); }
    else console.log(`rebuilt in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (again) rebuild();
  });
}
if (autoBuild) {
  const since = Date.now() + 1000; // macOS can deliver changes from just before the watch started: skip those
  try {
    fs.watch(repo, { recursive: true }, (_e, f) => {
      if (Date.now() < since || ignored(f?.toString())) return;
      clearTimeout(timer); timer = setTimeout(rebuild, 1200);
    });
  } catch (e) { console.error(`Can't watch ${repo} for changes (${e.message}); pages still reload when the atlas is rebuilt.`); }
}
// Whoever rebuilt the page (us, the turn hook, /atlas): reload once it has settled.
let lastStamp = 0, pageTimer = null;
fs.watch(dir, (_e, f) => {
  if (f?.toString() !== "atlas.html") return;
  clearTimeout(pageTimer);
  pageTimer = setTimeout(() => {
    let m = 0; try { m = fs.statSync(page).mtimeMs; } catch { return; }
    if (m !== lastStamp) { lastStamp = m; tell("change", String(m)); }
  }, 400);
});
try { lastStamp = fs.statSync(page).mtimeMs; } catch {}

const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/__atlas/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`event: hello\ndata: ${lastStamp}\n\n`);
    clients.add(res); req.on("close", () => clients.delete(res));
    return;
  }
  let rel; try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end(); return; }
  if (rel.endsWith("/")) rel += rel === "/" ? "atlas.html" : "index.html";
  const file = path.resolve(dir, "." + rel);
  // Only the atlas folder, and never the model or the share copy's neighbours outside it.
  if (!file.startsWith(dir + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, body) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); return; }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(body);
  });
});
// Keep connections from idling out.
setInterval(() => { for (const res of clients) res.write(": ping\n\n"); }, 25000).unref();

let port = Number(opt("--port", 4747)), tries = 0;
server.on("error", (e) => {
  if (e.code === "EADDRINUSE" && tries++ < 20 && !args.includes("--port")) { server.listen(++port, "127.0.0.1"); return; }
  console.error(e.message); process.exit(1);
});
server.listen(port, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${port}/`;
  console.log(`Live atlas: ${url}${autoBuild ? " (rebuilds when files change)" : ""}. Ctrl-C stops it.`);
  if (!args.includes("--no-open")) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
    try { spawn(cmd, [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
  }
});
