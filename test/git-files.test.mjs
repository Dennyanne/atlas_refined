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

function arrowsIn(t, files, packages) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-git-manifests-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const model = { name: "Manifests", root: { id: "world", kind: "world", name: "Manifests", children: [
    { id: "app", kind: "system", name: "App", paths: ["**"] },
    { id: "outside", kind: "outside", name: "Outside", children: [{ id: "ext", kind: "external", name: "Package", detect: { packages } }] },
  ] } };
  for (const [file, text] of Object.entries({ ...files, ".atlas/model.json": JSON.stringify(model) })) {
    fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    fs.writeFileSync(path.join(repo, file), text);
  }
  execFileSync("git", ["-C", repo, "init", "-q"]);
  execFileSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-history", "--no-source"], { stdio: "pipe" });
  const data = JSON.parse(fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1]);
  const name = new Map(data.nodes.map((n) => [n.id, n.path || n.id]));
  return data.edges.map((e) => `${name.get(e.s)} -> ${name.get(e.t)}`).sort();
}

test("a Cargo.toml in an ignored folder doesn't make an outside crate part of the repo", (t) => {
  assert.deepEqual(arrowsIn(t, {
    ".gitignore": "target/\n",
    "Cargo.toml": '[package]\nname = "shop"\n',
    "src/main.rs": "mod cart;\nuse crate::cart::Cart;\nuse stripe::Client;\n",
    "src/cart.rs": "pub struct Cart;\n",
    "target/src/stripe/Cargo.toml": '[package]\nname = "stripe"\n',
  }, ["stripe"]), ["src/main.rs -> ext", "src/main.rs -> src/cart.rs"]);
});

test("a go.mod in an ignored folder doesn't make an outside module part of the repo", (t) => {
  assert.deepEqual(arrowsIn(t, {
    ".gitignore": "cache/\n",
    "go.mod": "module shop.dev/api\n",
    "main.go": 'package main\n\nimport (\n\t"github.com/acme/mail"\n\t"shop.dev/api/orders"\n)\n\nfunc main() { mail.Send(orders.All()) }\n',
    "orders/orders.go": "package orders\n\nfunc All() []string { return nil }\n",
    "cache/mail/go.mod": "module github.com/acme/mail\n",
  }, ["github.com/acme/mail"]), ["main.go -> ext", "main.go -> orders/orders.go"]);
});
