import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

test("CREATE TABLE in a JS string becomes a table, and raw SQL in code links to it", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-sql-code-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  write("server/storage.js", "export function open(db) {\n  db.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL);\n    CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id));`);\n}\n");
  write("server/orders.js", 'export const list = (db) => db.prepare("SELECT * FROM orders").all();\n');
  const model = {
    name: "SQL in code",
    open: ["world"],
    root: { id: "world", kind: "world", name: "SQL in code", children: [
      { id: "app", kind: "system", name: "App", summary: "App", children: [
        { id: "server", name: "Server", summary: "Server", paths: ["server/orders.js"] },
        { id: "db", kind: "datastore", tables: true, name: "Database", summary: "Data", paths: ["server/storage.js"] },
      ] },
    ] },
  };
  write(".atlas/model.json", JSON.stringify(model));
  execFileSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-history", "--no-source"], { stdio: "pipe" });

  const html = fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8");
  const data = JSON.parse(html.match(/const DATA=(.*?)<\/script>/s)[1]);
  assert.deepEqual(data.nodes.filter((n) => n.kind === "table").map((n) => n.name).sort(), ["orders", "users"]);
  assert.ok(data.edges.some((e) => e.s === "f:server/orders.js" && e.t === "t:orders"));
  assert.ok(data.edges.some((e) => e.s === "t:orders" && e.t === "t:users"));
});
