import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

// lib/used.js is imported, lib/dead.js and py/stale.py are not; the rest are entry points the scan must not flag.
function makeRepo(t, extra = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-orphans-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  write("src/main.js", 'import { used } from "../lib/used.js";\nused();\n');
  write("lib/used.js", "export const used = () => 1;\n");
  write("lib/dead.js", "export const dead = () => 2;\n");
  write("lib/used.test.js", 'import { used } from "./used.js";\n');
  write("lib/tool.js", "#!/usr/bin/env node\nconsole.log(1);\n");
  write("lib/plugin.js", "export default {};\n");
  write("lib/loaded.js", "export default {};\n");
  write("package.json", JSON.stringify({ name: "x", main: "lib/plugin.js" }));
  write("pages/home.js", "export default () => null;\n");
  write("vite.config.js", "export default {};\n");
  write("py/run.py", 'if __name__ == "__main__":\n    print(1)\n');
  write("py/stale.py", "def f():\n    return 1\n");
  write("cmd/tool.go", "package main\nfunc helper() {}\n");
  const model = {
    name: "Orphans", open: ["world"], ...extra,
    root: { id: "world", kind: "world", name: "Orphans", children: [
      { id: "app", kind: "system", name: "App", summary: "App", children: [
        { id: "code", name: "Code", summary: "Code", paths: ["**"] },
      ] },
    ] },
  };
  write(".atlas/model.json", JSON.stringify(model));
  return repo;
}
const run = (repo) => spawnSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-history", "--no-source"], { encoding: "utf8" });
const orphans = (repo) => JSON.parse(fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1])
  .nodes.filter((n) => n.orphan).map((n) => n.path).sort();

test("finds code nothing imports, and leaves entry points alone", (t) => {
  const repo = makeRepo(t);
  const r = run(repo);
  assert.equal(r.status, 0, r.stderr);
  // tests, executables, package.json "main", framework pages, config, __main__ scripts and Go are never orphans
  assert.deepEqual(orphans(repo), ["lib/dead.js", "lib/loaded.js", "py/stale.py"]);
  assert.match(r.stdout, /not imported by anything \(3; .*"entries"\):\n  lib\/dead\.js\n  lib\/loaded\.js\n  py\/stale\.py/);
});

test("the model's \"entries\" marks entry points the scan can't see", (t) => {
  const repo = makeRepo(t, { entries: ["lib/loaded.js", "py/**"] });
  const r = run(repo);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(orphans(repo), ["lib/dead.js"]);
});

test("a model link to a file counts as a use", (t) => {
  const repo = makeRepo(t, { links: [{ from: "app", to: "lib/dead.js", label: "loads" }] });
  run(repo);
  assert.ok(!orphans(repo).includes("lib/dead.js"));
});
