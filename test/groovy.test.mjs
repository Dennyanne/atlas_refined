// Groovy: imports and same-package references become arrows, like Java and Kotlin.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

function edgesOf(tree) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-groovy-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
  const model = { name: "groovy", root: { id: "world", name: "World", children: [{ id: "all", name: "All", paths: ["**"] }] } };
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify(model));
  const r = spawnSync(process.execPath, [build, path.join(repo, ".atlas", "model.json"), "--no-history", "--out", path.join(repo, "out.html")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(repo, "out.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  fs.rmSync(repo, { recursive: true, force: true });
  return new Set(data.edges.map((e) => `${e.s.replace(/^f:/, "")} -> ${e.t.replace(/^f:/, "")}`));
}

test("Groovy imports and same-package references make arrows", () => {
  const dir = "src/main/groovy/io/app";
  const edges = edgesOf({
    [`${dir}/Main.groovy`]: "package io.app\n\nimport io.app.util.Clock\n\nclass Main {\n  Store store = new Store()\n  Clock clock\n}\n",
    [`${dir}/Store.groovy`]: "package io.app\n\nclass Store {}\n",
    [`${dir}/util/Clock.groovy`]: "package io.app.util\n\nclass Clock {}\n",
  });
  assert.ok(edges.has(`${dir}/Main.groovy -> ${dir}/util/Clock.groovy`), [...edges].join(", "));
  assert.ok(edges.has(`${dir}/Main.groovy -> ${dir}/Store.groovy`), [...edges].join(", "));
});
