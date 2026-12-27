import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

test("files with non-ASCII names keep their history, turns, arrows and diffs", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-history-names-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a]).toString().trim();
  const commit = (message) => { git("add", "-A", "--", "src"); git("commit", "-qm", message); };
  git("init", "-q");
  git("config", "core.quotepath", "true"); // git's default, whatever this machine is set to
  write("src/util.js", "export const a = 1;\n");
  write("src/café.js", "export const c = 1;\n");
  commit("add");
  write("src/café.js", 'import { a } from "./util.js";\nexport const c = a;\n');
  commit("edit");
  git("mv", "src/café.js", "src/বাংলা.js");
  commit("rename");
  const a = git("rev-parse", "HEAD^{tree}");
  write("src/বাংলা.js", "export const c = 2;\n");
  git("add", "-A", "--", "src");
  const b = git("write-tree");
  git("update-ref", "refs/atlas/turns/one/a", a);
  git("update-ref", "refs/atlas/turns/one/b", b);
  write(".git/atlas/turns.jsonl", JSON.stringify({ id: "one", t: new Date().toISOString(), a, b }) + "\n");
  write(".atlas/model.json", JSON.stringify({ name: "Names", root: { id: "world", kind: "world", name: "Names", children: [{ id: "src", name: "Src", paths: ["src/**"] }] } }));

  execFileSync(process.execPath, [build, path.join(repo, ".atlas/model.json")]);
  const page = fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8");
  const { history } = JSON.parse(page.match(/^<script>const DATA=(.*)<\/script>$/m)[1]);
  const changes = (c) => c.files.map((f) => [f.st, f.from, f.p].filter(Boolean).join(" "));

  assert.deepEqual(history.commits.map(changes), [
    ["A src/café.js", "A src/util.js"],
    ["M src/café.js"],
    ["R src/café.js src/বাংলা.js"],
  ]);
  assert.equal(history.commits[1].edges.add.length, 1);
  assert.deepEqual(history.turns.map(changes), [["M src/বাংলা.js"]]);
  const diffs = JSON.parse(fs.readFileSync(path.join(repo, ".atlas/diffs.json"), "utf8"));
  assert.deepEqual(Object.keys(diffs[history.commits[1].h]), ["src/café.js"]);
  assert.deepEqual(Object.keys(diffs["t-one"]), ["src/বাংলা.js"]);
});
