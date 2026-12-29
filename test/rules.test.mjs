import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

// ui -> api -> core, ui -> db (forbidden), core -> util (not in its "only" list), and core <-> api, a cycle.
function makeRepo(t, rules) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-rules-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  write("ui/page.js", 'import { get } from "../api/get.js";\nimport { db } from "../db/client.js";\nexport const page = () => get(db);\n');
  write("api/get.js", 'import { rule } from "../core/rule.js";\nexport const get = (x) => rule(x);\nexport const shape = 1;\n');
  write("core/rule.js", 'import { shape } from "../api/get.js";\nimport { pad } from "../util/pad.js";\nexport const rule = (x) => pad(x) + shape;\n');
  write("util/pad.js", "export const pad = (x) => x;\n");
  write("db/client.js", "export const db = {};\n");
  const model = {
    name: "Rules", open: ["world"], ...(rules ? { rules } : {}),
    root: { id: "world", kind: "world", name: "Rules", children: [
      { id: "app", kind: "system", name: "App", summary: "App", children: [
        { id: "front", kind: "container", name: "Front", summary: "Front", children: [{ id: "ui", name: "UI", summary: "UI", paths: ["ui/**"] }] },
        { id: "back", kind: "container", name: "Back", summary: "Back", children: [
          { id: "api", name: "API", summary: "API", paths: ["api/**"] },
          { id: "core", name: "Core", summary: "Core", paths: ["core/**"] },
          { id: "util", name: "Util", summary: "Util", paths: ["util/**"] },
        ] },
        { id: "db", kind: "datastore", name: "DB", summary: "DB", paths: ["db/**"] },
      ] },
    ] },
  };
  write(".atlas/model.json", JSON.stringify(model));
  return repo;
}
const run = (repo, ...args) => spawnSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-history", "--no-source", ...args], { encoding: "utf8" });
const pageData = (repo) => JSON.parse(fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1]);
const pairs = (data) => data.violations.map((v) => `${v.s} -> ${v.t} #${v.r}`).sort();

test("a forbidden arrow is a violation, at any box level", (t) => {
  const repo = makeRepo(t, [{ from: "front", to: "db", why: "the UI goes through the API" }]);
  const r = run(repo);
  assert.equal(r.status, 0, r.stderr);
  const data = pageData(repo);
  assert.deepEqual(pairs(data), ["f:ui/page.js -> f:db/client.js #0"]);
  assert.deepEqual(data.rules, [{ from: "front", to: "db", why: "the UI goes through the API" }]);
  assert.match(r.stdout, /rule violations \(1\):\n {2}ui\/page\.js -> db\/client\.js {2}\(front must not use db: the UI goes through the API\)/);
});

test('an "only" rule allows its own box and the boxes listed, nothing else', (t) => {
  const repo = makeRepo(t, [{ from: "core", only: ["util"] }]);
  run(repo);
  assert.deepEqual(pairs(pageData(repo)), ["f:core/rule.js -> f:api/get.js #0"]);
});

test("--check exits 1 when a rule is broken, 0 when none is", (t) => {
  const broken = makeRepo(t, [{ from: "ui", to: "db" }]);
  assert.equal(run(broken, "--check").status, 1);
  const clean = makeRepo(t, [{ from: "db", to: "ui" }]);
  const r = run(clean, "--check");
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /rules: 1, no violations/);
});

test("a rule naming an unknown box, or missing its target, is a warning and checks nothing", (t) => {
  const repo = makeRepo(t, [{ from: "nope", to: "db" }, { from: "ui" }]);
  const r = run(repo, "--check");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /rule 1 names unknown box "nope"/);
  assert.match(r.stdout, /rule 2 needs "from" and "to" or "only"/);
  assert.deepEqual(pageData(repo).violations, []);
});

test("--mermaid writes the map down to groups, rule breaks red and cycles amber", (t) => {
  const repo = makeRepo(t, [{ from: "front", to: "db" }]);
  const out = path.join(repo, "docs/map.mmd");
  const r = run(repo, "--mermaid", out);
  assert.equal(r.status, 0, r.stderr);
  const m = fs.readFileSync(out, "utf8");
  assert.match(m, /^flowchart LR\n {2}subgraph n0\["App"\]\n {4}subgraph n1\["Front"\]\n {6}n2\["UI"\]/);
  assert.match(m, / {4}n7\[\("DB"\)\]/);
  const arrows = m.split("\n").filter((l) => l.includes("-->"));
  assert.deepEqual(arrows.map((l) => l.trim()), ["n4 --> n5", "n5 --> n4", "n5 --> n6", "n2 --> n4", "n2 --> n7"]);
  assert.match(m, /linkStyle 4 stroke:#d4475c/);
  assert.match(m, /linkStyle 0,1 stroke:#d98a00/);
  assert.match(r.stdout, /mermaid: 8 boxes, 5 arrows ->/);
});

test("groups that reach each other through imports are listed as a cycle", (t) => {
  const repo = makeRepo(t);
  const r = run(repo);
  assert.match(r.stdout, /cycles between groups \(1\):\n {2}API <-> Core\n {4}api\/get\.js -> core\/rule\.js\n {4}core\/rule\.js -> api\/get\.js/);
  assert.deepEqual(pageData(repo).violations, []);
});

test("the build lists the files most others import", (t) => {
  const repo = makeRepo(t);
  for (const f of ["ui/a.js", "ui/b.js", "ui/c.js"]) fs.writeFileSync(path.join(repo, f), 'import { pad } from "../util/pad.js";\nexport const x = pad;\n');
  const r = run(repo);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /most used \(files that import it\):\n  util\/pad\.js  4/);
});
