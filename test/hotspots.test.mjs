import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

// A small repo: api.js and client.js always change together with no import between them; util.js is imported by
// api.js and changes with it; a rename keeps its history; one huge commit touches everything and is ignored for coupling.
function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-hotspots-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  const commit = (msg) => { git("add", "-A"); git("-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", msg); };
  git("init", "-q");
  write("src/util.js", "export const u = 1;\n");
  write("src/api.js", 'import { u } from "./util.js";\nexport const api = u;\n');
  write("src/client.js", "export const client = 0;\n");
  write("src/old-name.js", "export const x = 0;\n");
  commit("start");
  for (let i = 1; i <= 4; i++) {
    write("src/api.js", `import { u } from "./util.js";\nexport const api = u + ${i};\n`);
    write("src/client.js", `export const client = ${i};\n`);
    write("src/util.js", `export const u = ${i + 1};\n`);
    commit(`change ${i}`);
  }
  write("src/old-name.js", "export const x = 1;\n"); commit("touch old name");
  git("mv", "src/old-name.js", "src/new-name.js"); commit("rename");
  write("src/new-name.js", "export const x = 2;\n"); commit("touch new name");
  for (let i = 0; i < 35; i++) write(`src/gen/g${i}.js`, `export const g = ${i};\n`);
  write("src/api.js", 'import { u } from "./util.js";\nexport const api = u + 9;\n');
  write("src/client.js", "export const client = 9;\n");
  commit("generate");
  const model = {
    name: "Hot", open: ["world"],
    root: { id: "world", kind: "world", name: "Hot", children: [
      { id: "app", kind: "system", name: "App", summary: "App", children: [{ id: "src", name: "Src", summary: "Src", paths: ["src/**"] }] },
    ] },
  };
  write(".atlas/model.json", JSON.stringify(model));
  return repo;
}

const run = (repo, ...args) => execFileSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-source", ...args], { stdio: "pipe" }).toString();
const pageData = (repo) => JSON.parse(fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1]);

test("file boxes carry how many commits changed them, following renames", (t) => {
  const repo = makeRepo(t);
  run(repo);
  const n = new Map(pageData(repo).nodes.map((x) => [x.id, x]));
  assert.equal(n.get("f:src/api.js").revs, 6);
  assert.equal(n.get("f:src/util.js").revs, 5);
  assert.equal(n.get("f:src/new-name.js").revs, 4); // start, touch old name, rename, touch new name
  assert.ok(n.get("f:src/api.js").churn > 0);
});

test("files that change together with no import between them are coupled; imported pairs and huge commits are not", (t) => {
  const repo = makeRepo(t);
  const out = run(repo);
  const { coupling } = pageData(repo).history;
  const pairs = coupling.map((c) => [c.s, c.t].sort().join(" "));
  assert.ok(pairs.includes("f:src/api.js f:src/client.js"), JSON.stringify(coupling));
  assert.ok(!pairs.includes("f:src/api.js f:src/util.js"), "an import already explains it");
  const c = coupling.find((x) => [x.s, x.t].sort().join(" ") === "f:src/api.js f:src/client.js");
  assert.equal(c.n, 5); // the start and four changes; the 37-file commit doesn't count
  assert.ok(!pairs.some((p) => p.includes("src/gen/")));
  assert.match(out, /hotspots \(commits × lines\):/);
  assert.match(out, /change together, no import/);
});

test("--coupling-min raises the bar", (t) => {
  const repo = makeRepo(t);
  run(repo, "--coupling-min", "6");
  assert.deepEqual(pageData(repo).history.coupling, []);
});

test("without history there are no hotspots", (t) => {
  const repo = makeRepo(t);
  run(repo, "--no-history");
  const data = pageData(repo);
  assert.equal(data.history, null);
  assert.ok(data.nodes.every((x) => x.revs === undefined));
});
