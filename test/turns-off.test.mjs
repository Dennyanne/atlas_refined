// Recording Claude turns can be turned off (#37): "turns": false in the model for everyone using the repo, or
// `git config atlas.turns false` for one clone. Then the hook keeps no snapshot or prompt, and the page shows no turns.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas");
const git = (cwd, ...a) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).stdout.trim();
const hook = (repo, ev, prompt = "") => spawnSync(process.execPath, [path.join(dir, "turn-hook.mjs"), ev], { input: JSON.stringify({ cwd: repo, session_id: "s1", prompt }), encoding: "utf8" });
const modelF = (repo) => path.join(repo, ".atlas", "model.json");
const setModel = (repo, extra = {}) => fs.writeFileSync(modelF(repo), JSON.stringify({ name: "t", root: { id: "w", kind: "world", name: "t", children: [{ id: "g", name: "Code", paths: ["**"] }] }, ...extra }));

function repo(extra) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-off-"));
  git(r, "init", "-q"); git(r, "config", "user.email", "t@example.invalid"); git(r, "config", "user.name", "t");
  fs.writeFileSync(path.join(r, ".gitignore"), ".atlas/*\n");
  fs.writeFileSync(path.join(r, "a.js"), "export const a = 1;\n");
  fs.mkdirSync(path.join(r, ".atlas"));
  setModel(r, extra);
  git(r, "add", "-A"); git(r, "commit", "-qm", "first");
  fs.mkdirSync(path.join(r, ".git", "atlas"), { recursive: true });
  fs.writeFileSync(path.join(r, ".git", "atlas", "enabled"), ""); // as /atlas leaves it
  return r;
}
const turn = (r) => { hook(r, "start", "secret plan"); fs.writeFileSync(path.join(r, "a.js"), `export const a = ${Math.random()};\n`); hook(r, "stop"); };
const recorded = (r) => fs.existsSync(path.join(r, ".git", "atlas", "turns.jsonl"));
const nothingKept = (r) => {
  assert.equal(recorded(r), false, "no turn log");
  assert.equal(git(r, "for-each-ref", "refs/atlas"), "", "no snapshot refs");
  const state = path.join(r, ".git", "atlas", "turn-s1.json");
  if (fs.existsSync(state)) assert.doesNotMatch(fs.readFileSync(state, "utf8"), /secret plan/, "the prompt isn't kept");
};
const pageTurns = (r) => {
  const out = path.join(r, ".atlas", "atlas.html");
  const b = spawnSync(process.execPath, [path.join(dir, "build.mjs"), modelF(r), "--out", out], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  const data = JSON.parse(fs.readFileSync(out, "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  return data.history.turns.length;
};

test('"turns": false in the model keeps nothing', () => {
  const r = repo({ turns: false });
  turn(r);
  nothingKept(r);
  fs.rmSync(r, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // the hook's rebuild may still be writing here (seconds on CI): retries for ~50 s
});

test("git config atlas.turns false keeps nothing in this clone", () => {
  const r = repo();
  git(r, "config", "atlas.turns", "false");
  turn(r);
  nothingKept(r);
  git(r, "config", "--unset", "atlas.turns");
  turn(r);
  assert.equal(recorded(r), true, "recording comes back once the setting is removed");
  fs.rmSync(r, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // the hook's rebuild may still be writing here (seconds on CI): retries for ~50 s
});

test("turning it off hides turns already recorded from the page", () => {
  const r = repo();
  turn(r);
  assert.equal(pageTurns(r), 1);
  setModel(r, { turns: false });
  assert.equal(pageTurns(r), 0);
  fs.rmSync(r, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); // the hook's rebuild may still be writing here (seconds on CI): retries for ~50 s
});
