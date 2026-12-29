// Python: absolute and relative imports become arrows between the files they name.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

function edgesOf(tree) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-py-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
  const model = { name: "py", root: { id: "world", name: "World", children: [{ id: "all", name: "All", paths: ["**"] }] } };
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify(model));
  const r = spawnSync(process.execPath, [build, path.join(repo, ".atlas", "model.json"), "--no-history", "--out", path.join(repo, "out.html")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(repo, "out.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  fs.rmSync(repo, { recursive: true, force: true });
  return new Set(data.edges.map((e) => `${e.s.replace(/^f:/, "")} -> ${e.t.replace(/^f:/, "")}`));
}

test("consecutive from-imports each make an arrow (#11)", () => {
  const edges = edgesOf({
    "app/main.py": [
      "from app.a import x",
      "from app.b import y",
      "from app.c import (",
      "    z,  # the first one",
      "    w,",
      ")",
      "from app.d import v",
      "",
    ].join("\n"),
    "app/a.py": "x = 1\n",
    "app/b.py": "y = 1\n",
    "app/c.py": "z = w = 1\n",
    "app/d.py": "v = 1\n",
  });
  for (const m of ["a", "b", "c", "d"]) assert.ok(edges.has(`app/main.py -> app/${m}.py`), `main -> ${m}: ${[...edges]}`);
});

test("a package under src/ in a project folder resolves from below src/", () => {
  const edges = edgesOf({
    "services/worker/src/worker/__init__.py": "",
    "services/worker/src/worker/main.py": "from worker.jobs import run\nimport worker.queue\n",
    "services/worker/src/worker/jobs.py": "def run(): pass\n",
    "services/worker/src/worker/queue.py": "",
  });
  assert.ok(edges.has("services/worker/src/worker/main.py -> services/worker/src/worker/jobs.py"), [...edges].join(", "));
  assert.ok(edges.has("services/worker/src/worker/main.py -> services/worker/src/worker/queue.py"), [...edges].join(", "));
});

test("a plain import with something after it on the line makes an arrow", () => {
  const edges = edgesOf({
    "app/main.py": "import app.a  # noqa: F401\nimport app.b as b # the second one\nimport app.c; app.c.go()\nimport app.d\n",
    "app/a.py": "",
    "app/b.py": "",
    "app/c.py": "",
    "app/d.py": "",
  });
  for (const m of ["a", "b", "c", "d"]) assert.ok(edges.has(`app/main.py -> app/${m}.py`), `main -> ${m}: ${[...edges]}`);
});
