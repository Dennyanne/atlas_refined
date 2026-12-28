import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

test("commit and turn diffs are kept when git config changes prefixes or sets an external diff", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-diff-config-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  const git = (...a) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...a]).toString().trim();
  git("init", "-q");
  write("src/util.js", "export const a = 1;\n");
  git("add", "-A", "--", "src");
  git("commit", "-qm", "add");
  const a = git("rev-parse", "HEAD^{tree}");
  write("src/util.js", "export const a = 2;\n");
  git("add", "-A", "--", "src");
  const b = git("write-tree");
  git("update-ref", "refs/atlas/turns/one/a", a);
  git("update-ref", "refs/atlas/turns/one/b", b);
  write(".git/atlas/turns.jsonl", JSON.stringify({ id: "one", t: new Date().toISOString(), a, b }) + "\n");
  write(".atlas/model.json", JSON.stringify({ name: "Config", root: { id: "world", kind: "world", name: "Config", children: [{ id: "src", name: "Src", paths: ["src/**"] }] } }));

  for (const [key, value] of [["diff.noprefix", "true"], ["diff.srcPrefix", "old/"], ["diff.dstPrefix", "new/"], ["diff.external", "true"]]) {
    git("config", key, value);
    execFileSync(process.execPath, [build, path.join(repo, ".atlas/model.json")]);
    const diffs = JSON.parse(fs.readFileSync(path.join(repo, ".atlas/diffs.json"), "utf8"));
    assert.equal(Object.keys(diffs).length, 2, key);
    for (const d of Object.values(diffs)) assert.match(d["src/util.js"], /^diff --git a\/src\/util\.js b\/src\/util\.js\n[\s\S]*^@@ /m, key);
    git("config", "--unset", key);
  }
});
