// The turn hook records only clones where /atlas has run. A repo that ships its own .atlas/model.json is left alone
// until someone builds it here, and the hook's own rebuilds don't opt a repo in.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas");
const git = (cwd, ...a) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).stdout.trim();

function clone() { // a repo as it arrives from a clone: model committed, nothing in .git/atlas
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-optin-"));
  git(repo, "init", "-q"); git(repo, "config", "user.email", "t@example.invalid"); git(repo, "config", "user.name", "t");
  fs.writeFileSync(path.join(repo, "a.js"), "export const a = 1;\n");
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify({ name: "t", root: { id: "w", kind: "world", name: "t", children: [{ id: "g", name: "Code", paths: ["**"] }] } }));
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "first");
  return repo;
}
const hook = (repo, ev, prompt = "") => spawnSync(process.execPath, [path.join(dir, "turn-hook.mjs"), ev], { input: JSON.stringify({ cwd: repo, session_id: "s1", prompt }), encoding: "utf8" });
const turn = (repo) => { hook(repo, "start", "edit a"); fs.writeFileSync(path.join(repo, "a.js"), `export const a = ${Math.random()};\n`); hook(repo, "stop"); };
const build = (repo, env = {}) => spawnSync(process.execPath, [path.join(dir, "build.mjs"), path.join(repo, ".atlas", "model.json")], { env: { ...process.env, ...env }, encoding: "utf8" });
const turns = (repo) => fs.existsSync(path.join(repo, ".git", "atlas", "turns.jsonl"));

test("a cloned repo with a model is ignored until /atlas runs in it", () => {
  const repo = clone();
  turn(repo);
  assert.equal(turns(repo), false);
  assert.equal(fs.existsSync(path.join(repo, ".git", "atlas")), false, "the hook writes nothing");
  assert.equal(git(repo, "for-each-ref", "refs/atlas"), "");
  assert.equal(build(repo).status, 0);
  assert.ok(fs.existsSync(path.join(repo, ".git", "atlas", "enabled")));
  turn(repo);
  assert.equal(turns(repo), true);
  fs.rmSync(repo, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // the hook's rebuild may still be writing here (seconds on CI): retries for ~50 s
});

test("a rebuild started by the hook doesn't opt the repo in", () => {
  const repo = clone();
  assert.equal(build(repo, { ATLAS_HOOK: "1" }).status, 0);
  assert.equal(fs.existsSync(path.join(repo, ".git", "atlas", "enabled")), false);
  fs.rmSync(repo, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // the hook's rebuild may still be writing here (seconds on CI): retries for ~50 s
});
