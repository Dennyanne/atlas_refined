// The turn hook snapshots through a copy of the real index. Git decides whether a cached entry can be trusted by
// comparing it with the index file's mtime, so the copy must keep that mtime: otherwise a same-size edit made in the
// same second as the last commit looks unchanged once the turn ends a second later, and the turn is dropped (#29).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const hookFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "turn-hook.mjs");
const git = (cwd, ...a) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).stdout;
const hook = (repo, ev, prompt = "") => spawnSync(process.execPath, [hookFile, ev], { input: JSON.stringify({ cwd: repo, session_id: "s1", prompt }), encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-hook-"));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  fs.mkdirSync(path.join(dir, ".atlas"));
  fs.writeFileSync(path.join(dir, ".atlas", "model.json"), JSON.stringify({ name: "t", root: { id: "w", kind: "world", name: "t", children: [{ id: "g", name: "Code", paths: ["**"] }] } }));
  fs.mkdirSync(path.join(dir, ".git", "atlas"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "atlas", "enabled"), ""); // as /atlas leaves it
  return dir;
}

test("a same-size edit made in the same second as the last commit is recorded when the turn ends a second later", async () => {
  const dir = repo();
  await sleep(1000 - (Date.now() % 1000) + 50); // just past a second boundary
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 1;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "first");
  hook(dir, "start", "bump a");
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 2;\n"); // same size, most likely in the commit's second
  const index = path.join(dir, ".git", "index");
  const before = { bytes: fs.readFileSync(index), mtime: fs.statSync(index).mtimeMs };
  await sleep(1100); // the turn ends in a later second
  hook(dir, "stop");

  const f = path.join(dir, ".git", "atlas", "turns.jsonl");
  const lines = fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean) : [];
  assert.equal(lines.length, 1, "the turn is recorded");
  const t = JSON.parse(lines[0]);
  assert.equal(t.prompt, "bump a");
  assert.notEqual(t.a, t.b);
  assert.match(git(dir, "diff", "--stat", t.a, t.b), /a\.js/);

  // The hook works on its own copy: the real index is left as it was.
  assert.deepEqual(fs.readFileSync(index), before.bytes);
  assert.equal(fs.statSync(index).mtimeMs, before.mtime);
  assert.equal(git(dir, "status", "--porcelain", "--", "a.js"), " M a.js\n");
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // the hook's rebuild may still be writing here (seconds on CI): retries for ~50 s
});

test("a repo that ignores the whole .atlas folder still records turns", () => {
  const dir = repo();
  fs.writeFileSync(path.join(dir, ".gitignore"), ".atlas/\n");
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 1;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "first");
  hook(dir, "start", "grow a");
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 1;\nexport const b = 2;\n");
  hook(dir, "stop");

  const f = path.join(dir, ".git", "atlas", "turns.jsonl");
  const lines = fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean) : [];
  assert.equal(lines.length, 1, "the turn is recorded");
  const t = JSON.parse(lines[0]);
  assert.match(git(dir, "diff", "--stat", t.a, t.b), /a\.js/);
  assert.doesNotMatch(git(dir, "ls-tree", "-r", "--name-only", t.b), /^\.atlas\//m);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // the hook's rebuild may still be writing here (seconds on CI): retries for ~50 s
});
