import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

test("in a git repo a tracked build/ folder is mapped, ignored output is not, and a force-tracked ignored folder is", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-git-files-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  execFileSync("git", ["-C", repo, "init", "-q"]);
  write(".gitignore", "dist/\n/build/\n");
  write("scripts/build/make.js", "export const make = 1;\n");
  write("dist/bundle.js", "export const out = 1;\n");
  write("build/output.js", "export const generated = 1;\n");
  write("build/pinned.js", "export const pinned = 1;\n");
  execFileSync("git", ["-C", repo, "add", "-f", "build/pinned.js"]);
  fs.symlinkSync("make.js", path.join(repo, "scripts/link.js"));
  write("app.js", "export const app = 1;\n");

  const model = {
    name: "Git files",
    open: ["world"],
    root: { id: "world", kind: "world", name: "Git files", children: [
      { id: "app", kind: "system", name: "App", summary: "App", children: [
        { id: "scripts", name: "Scripts", summary: "Scripts", paths: ["scripts/**"] },
        { id: "rest", name: "Rest", summary: "Rest", paths: ["**"] },
      ] },
    ] },
  };
  write(".atlas/model.json", JSON.stringify(model));
  execFileSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-history", "--no-source"], { stdio: "pipe" });

  const html = fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8");
  const data = JSON.parse(html.match(/const DATA=(.*?)<\/script>/s)[1]);
  const paths = data.nodes.filter((n) => n.kind === "file").map((n) => n.path).sort();
  assert.deepEqual(paths, ["app.js", "build/pinned.js", "scripts/build/make.js"]);
});
