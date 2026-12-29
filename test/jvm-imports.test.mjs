// Java and Kotlin: explicit and wildcard imports become arrows between the files they name.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

function edgesOf(tree) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-jvm-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  }
  const model = { name: "jvm", root: { id: "world", name: "World", children: [{ id: "all", name: "All", paths: ["**"] }] } };
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify(model));
  const r = spawnSync(process.execPath, [build, path.join(repo, ".atlas", "model.json"), "--no-history", "--out", path.join(repo, "out.html")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(repo, "out.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  fs.rmSync(repo, { recursive: true, force: true });
  return new Set(data.edges.map((e) => `${e.s.replace(/^f:/, "")} -> ${e.t.replace(/^f:/, "")}`));
}

test("Java imports with a comment after them make arrows", () => {
  const edges = edgesOf({
    "src/main/java/io/app/Main.java": "package io.app;\n\nimport io.app.util.Clock; // wall clock\nimport static io.app.util.Maths.max; /* faster */\nimport io.app.store.*; // all of them\n\nclass Main { Clock clock; Disk disk; }\n",
    "src/main/java/io/app/util/Clock.java": "package io.app.util;\n\npublic class Clock {}\n",
    "src/main/java/io/app/util/Maths.java": "package io.app.util;\n\npublic class Maths {}\n",
    "src/main/java/io/app/store/Disk.java": "package io.app.store;\n\npublic class Disk {}\n",
  });
  for (const t of ["util/Clock", "util/Maths", "store/Disk"]) assert.ok(edges.has(`src/main/java/io/app/Main.java -> src/main/java/io/app/${t}.java`), `Main -> ${t}: ${[...edges]}`);
});

test("a Kotlin import with an alias makes an arrow", () => {
  const edges = edgesOf({
    "src/main/kotlin/io/app/Main.kt": "package io.app\n\nimport io.app.util.Clock as WallClock\n\nclass Main { val clock = WallClock() }\n",
    "src/main/kotlin/io/app/util/Clock.kt": "package io.app.util\n\nclass Clock\n",
  });
  assert.ok(edges.has("src/main/kotlin/io/app/Main.kt -> src/main/kotlin/io/app/util/Clock.kt"), [...edges].join(", "));
});
