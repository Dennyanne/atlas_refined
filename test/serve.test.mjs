// Live atlas (serve.mjs): serves only the atlas folder, rebuilds when a repo file changes, and tells open pages to reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));
const serve = fileURLToPath(new URL("../skills/atlas/serve.mjs", import.meta.url));

function repoWithAtlas(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-serve-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  git("init", "-q"); git("config", "user.name", "Atlas test"); git("config", "user.email", "atlas-test@example.invalid");
  fs.writeFileSync(path.join(repo, "main.js"), "export const value = 1;\n");
  git("add", "main.js"); git("commit", "-qm", "Add fixture file");
  fs.mkdirSync(path.join(repo, ".atlas"));
  const model = path.join(repo, ".atlas", "model.json");
  fs.writeFileSync(model, JSON.stringify({ name: "Live", root: { id: "world", name: "World", children: [{ id: "g", name: "Group", paths: ["**"] }] } }));
  execFileSync(process.execPath, [build, model, "--no-history"], { stdio: "pipe" });
  return repo;
}

function start(t, repo, extra = []) {
  const p = spawn(process.execPath, [serve, repo, "--no-open", "--port", String(20000 + Math.floor(Math.random() * 20000)), ...extra], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => p.kill());
  return new Promise((ok, fail) => {
    let out = "";
    p.stdout.on("data", (d) => { out += d; const m = out.match(/http:\/\/127\.0\.0\.1:(\d+)\//); if (m) ok(m[0]); });
    p.on("exit", (c) => fail(new Error("server exited " + c)));
    setTimeout(() => fail(new Error("server didn't start: " + out)), 5000);
  });
}

// Reads server-sent events until one named `want` arrives.
async function waitFor(url, want, ms, trigger) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), ms);
  const res = await fetch(url + "__atlas/events", { signal: ctrl.signal });
  const seen = [], reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "", fired = false;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value);
      for (const m of buf.matchAll(/event: (\w+)/g)) seen.push(m[1]);
      buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
      if (!fired && seen.includes("hello")) { fired = true; trigger(); }
      if (seen.includes(want)) return seen;
    }
  } catch (e) { if (e.name !== "AbortError") throw e; } finally { clearTimeout(timer); ctrl.abort(); }
  return seen;
}

test("serves the atlas page and nothing outside the atlas folder", async (t) => {
  const repo = repoWithAtlas(t), url = await start(t, repo, ["--no-build"]);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Live atlas/);
  assert.notEqual((await fetch(url + "..%2Fmain.js")).status, 200);
  assert.equal((await fetch(url + "nope.json")).status, 404);
});

test("a changed repo file rebuilds the page and tells open pages to reload", async (t) => {
  const repo = repoWithAtlas(t), url = await start(t, repo);
  const before = fs.statSync(path.join(repo, ".atlas", "atlas.html")).mtimeMs;
  await new Promise((r) => setTimeout(r, 1200));
  const seen = await waitFor(url, "change", 15000, () => fs.writeFileSync(path.join(repo, "extra.js"), "import { value } from './main.js';\n"));
  assert.ok(seen.includes("building"), "said it was rebuilding: " + seen);
  assert.ok(seen.includes("change"), "told the page to reload: " + seen);
  assert.ok(fs.statSync(path.join(repo, ".atlas", "atlas.html")).mtimeMs > before);
  assert.match(fs.readFileSync(path.join(repo, ".atlas", "atlas.html"), "utf8"), /extra\.js/);
});

test("changes inside .git and .atlas don't trigger a rebuild", async (t) => {
  const repo = repoWithAtlas(t), url = await start(t, repo);
  await new Promise((r) => setTimeout(r, 1200)); // past the server's start-up quiet second
  const seen = await waitFor(url, "building", 3000, () => {
    fs.writeFileSync(path.join(repo, ".atlas", "notes.txt"), "x");
    fs.writeFileSync(path.join(repo, ".git", "scratch"), "x");
  });
  assert.ok(!seen.includes("building"), "no rebuild: " + seen);
});
