import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

// main: ui -> api. The branch then makes ui reach db (a rule break), commits that, leaves an edit to api
// uncommitted and adds a new file it hasn't committed. main moves on too, which the branch must not show.
function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-branch-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  const git = (...a) => { const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.com"); git("config", "user.name", "T"); git("config", "commit.gpgsign", "false");
  write("ui/page.js", 'import { get } from "../api/get.js";\nexport const page = () => get();\n');
  write("api/get.js", "export const get = () => 1;\n");
  write("db/client.js", "export const db = {};\n");
  write("other/x.js", "export const x = 1;\n");
  write(".atlas/model.json", JSON.stringify({
    name: "Branch", open: ["world"], rules: [{ from: "ui", to: "db", why: "the UI goes through the API" }],
    root: { id: "world", kind: "world", name: "Branch", children: [
      { id: "app", kind: "system", name: "App", summary: "App", children: [
        { id: "ui", name: "UI", summary: "UI", paths: ["ui/**"] },
        { id: "api", name: "API", summary: "API", paths: ["api/**"] },
        { id: "db", kind: "datastore", name: "DB", summary: "DB", paths: ["db/**"] },
        { id: "other", name: "Other", summary: "Other", paths: ["other/**"] },
      ] },
    ] },
  }));
  git("add", "-A"); git("commit", "-qm", "start");
  git("checkout", "-qb", "feature");
  write("ui/page.js", 'import { get } from "../api/get.js";\nimport { db } from "../db/client.js";\nexport const page = () => get(db);\n');
  git("commit", "-qam", "ui reads the db");
  git("checkout", "-q", "main");
  write("other/x.js", "export const x = 2;\n");
  git("commit", "-qam", "main moves on");
  git("checkout", "-q", "feature");
  write("api/get.js", "export const get = (d) => d;\n"); // uncommitted
  write("api/new.js", "export const fresh = 1;\nexport const two = 2;\n"); // untracked
  return repo;
}
const run = (repo, ...args) => spawnSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-source", ...args], { encoding: "utf8" });
const pageData = (repo) => JSON.parse(fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1]);

test("--base shows what the branch changed since it left main, uncommitted work included", (t) => {
  const repo = makeRepo(t);
  const r = run(repo, "--base", "main");
  assert.equal(r.status, 0, r.stderr);
  const b = pageData(repo).history.branch;
  assert.equal(b.h, "branch");
  assert.equal(b.br.base, "main");
  assert.equal(b.br.name, "feature");
  const files = Object.fromEntries(b.files.map((f) => [f.p, f.st]));
  // committed, uncommitted and untracked; not main's own change to other/x.js
  assert.deepEqual(files, { "api/get.js": "M", "api/new.js": "A", "ui/page.js": "M" });
  assert.deepEqual(b.edges.add, [["f:ui/page.js", "f:db/client.js"]]);
  assert.match(r.stdout, /branch feature since main \(from \w{7}\): 3 files on the map/);
  assert.match(r.stdout, /new arrows: ui\/page\.js -> db\/client\.js/);
  assert.match(r.stdout, /breaks a rule \(1\): ui\/page\.js -> db\/client\.js/);
  const diffs = JSON.parse(fs.readFileSync(path.join(repo, ".atlas/diffs.json"), "utf8")).branch;
  assert.match(diffs["api/get.js"], /^\+export const get = \(d\) => d;$/m);
  assert.match(diffs["api/new.js"], /^\+export const two = 2;$/m);
});

test("without --base there is no branch, and a base git can't find only warns", (t) => {
  const repo = makeRepo(t);
  assert.equal(pageData((run(repo), repo)).history.branch, undefined);
  const r = run(repo, "--base", "nope");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /--base: can't find where this branch left "nope"/);
  assert.equal(pageData(repo).history.branch, undefined);
});
