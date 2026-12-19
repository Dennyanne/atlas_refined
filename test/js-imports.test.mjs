// JS/TS: relative imports and tsconfig (or jsconfig) aliases become arrows between the files they name.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "build.mjs");

function edgesOf(tree) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-js-"));
  for (const [f, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), typeof text === "string" ? text : JSON.stringify(text));
  }
  const model = { name: "js", root: { id: "world", name: "World", children: [{ id: "all", name: "All", paths: ["**"] }] } };
  fs.mkdirSync(path.join(repo, ".atlas"));
  fs.writeFileSync(path.join(repo, ".atlas", "model.json"), JSON.stringify(model));
  const r = spawnSync(process.execPath, [build, path.join(repo, ".atlas", "model.json"), "--no-history", "--out", path.join(repo, "out.html")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(fs.readFileSync(path.join(repo, "out.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1].trim().replace(/;$/, ""));
  fs.rmSync(repo, { recursive: true, force: true });
  return new Set(data.edges.map((e) => `${e.s.replace(/^f:/, "")} -> ${e.t.replace(/^f:/, "")}`));
}
const has = (edges, edge) => assert.ok(edges.has(edge), `missing ${edge} in: ${[...edges].join(", ")}`);

test('a tsconfig "@/*" path wins over the built-in "@/" default', () => {
  has(edgesOf({
    "tsconfig.json": { compilerOptions: { paths: { "@/*": ["./src/*"] } } },
    "src/app.ts": 'import { b } from "@/lib/b";\n',
    "src/lib/b.ts": "export const b = 1;\n",
  }), "src/app.ts -> src/lib/b.ts");
  // with no tsconfig, "@/" still means the repo root
  has(edgesOf({
    "app.ts": 'import { b } from "@/lib/b";\n',
    "lib/b.ts": "export const b = 1;\n",
  }), "app.ts -> lib/b.ts");
});

test("each app resolves through its own tsconfig, extends and baseUrl included", () => {
  const edges = edgesOf({
    "tsconfig.base.json": { compilerOptions: { paths: { "@shared/*": ["packages/shared/src/*"] } } },
    "packages/shared/src/format.ts": "export const fmt = String;\n",
    "apps/web/tsconfig.json": { extends: "../../tsconfig.base.json" },
    "apps/web/src/main.ts": 'import { fmt } from "@shared/format";\n',
    "apps/api/tsconfig.json": { compilerOptions: { baseUrl: "src", paths: { "~/*": ["./*"] } } },
    "apps/api/src/server.ts": 'import express from "express";\nimport { users } from "routes/users";\nimport { db } from "~/db";\n',
    "apps/api/src/routes/users.ts": "export const users = [];\n",
    "apps/api/src/db.ts": "export const db = {};\n",
  });
  has(edges, "apps/web/src/main.ts -> packages/shared/src/format.ts");
  has(edges, "apps/api/src/server.ts -> apps/api/src/routes/users.ts");
  has(edges, "apps/api/src/server.ts -> apps/api/src/db.ts");
  assert.equal(edges.size, 3, [...edges].join(", "));
});

test("a JavaScript project's jsconfig.json aliases resolve like a tsconfig's", () => {
  const edges = edgesOf({
    "jsconfig.base.json": { compilerOptions: { paths: { "@shared/*": ["shared/*"] } } },
    "shared/format.js": "export const fmt = String;\n",
    "js/src/jsconfig.json": { compilerOptions: { baseUrl: ".", paths: { "~/*": ["./*"] } } },
    "js/src/index.js": "import { b } from '~/data/b';\nimport Card from '~/components/card';\nimport React from 'react';\n",
    "js/src/data/b.js": "export const b = 1;\n",
    "js/src/components/card/index.js": "export default () => null;\n",
    "admin/jsconfig.json": { extends: "../jsconfig.base.json" },
    "admin/main.js": 'import { fmt } from "@shared/format";\n',
  });
  has(edges, "js/src/index.js -> js/src/data/b.js");
  has(edges, "js/src/index.js -> js/src/components/card/index.js");
  has(edges, "admin/main.js -> shared/format.js");
  assert.equal(edges.size, 3, [...edges].join(", "));
});

test("a folder with both reads tsconfig.json, not jsconfig.json", () => {
  const edges = edgesOf({
    "tsconfig.json": { compilerOptions: { paths: { "~/*": ["./ts/*"] } } },
    "jsconfig.json": { compilerOptions: { paths: { "~/*": ["./js/*"] } } },
    "app.ts": 'import { x } from "~/x";\n',
    "ts/x.ts": "export const x = 1;\n",
    "js/x.js": "export const x = 2;\n",
  });
  has(edges, "app.ts -> ts/x.ts");
  assert.equal(edges.size, 1, [...edges].join(", "));
});

test('"./x.js" imports reach the TypeScript file they compile from', () => {
  const edges = edgesOf({
    "src/main.ts": 'import { a } from "./a.js";\nimport { b } from "./b.mjs";\nimport { C } from "./c.jsx";\n',
    "src/a.ts": "export const a = 1;\n",
    "src/b.mts": "export const b = 1;\n",
    "src/c.tsx": "export const C = () => null;\n",
  });
  for (const f of ["a.ts", "b.mts", "c.tsx"]) has(edges, `src/main.ts -> src/${f}`);
});

test("an import by a workspace package's name reaches its source", () => {
  const edges = edgesOf({
    "packages/ui/package.json": { name: "@acme/ui", exports: { ".": "./dist/index.js", "./button": { types: "./dist/button.d.ts", import: "./dist/button.js" }, "./icons/*": "./dist/icons/*.js" } },
    "packages/ui/src/index.ts": "export const Ui = 1;\n",
    "packages/ui/src/button.tsx": "export const Button = () => null;\n",
    "packages/ui/src/icons/star.tsx": "export const Star = () => null;\n",
    "packages/utils/package.json": { name: "utils", main: "index.js" },
    "packages/utils/index.ts": "export const pad = String;\n",
    "apps/web/src/main.ts": [
      'import { Ui } from "@acme/ui";',
      'import { Button } from "@acme/ui/button";',
      'import { Star } from "@acme/ui/icons/star";',
      'import { pad } from "utils";',
      'import React from "react";',
      "",
    ].join("\n"),
  });
  for (const f of ["ui/src/index.ts", "ui/src/button.tsx", "ui/src/icons/star.tsx", "utils/index.ts"]) has(edges, `apps/web/src/main.ts -> packages/${f}`);
  assert.equal(edges.size, 4, [...edges].join(", "));
});
