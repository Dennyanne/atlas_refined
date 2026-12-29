import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../skills/atlas/build.mjs", import.meta.url));

// Two people: Ana writes lib/ and web/a.js, Ben changes web/a.js once. CODEOWNERS names a default owner, a team for
// lib/ (anchored), and an owner for any util.js at any depth; the last matching line wins.
function makeRepo(t, owners) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-owners-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); };
  const git = (...a) => { const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  const commit = (who, msg) => { git("add", "-A"); git("-c", `user.name=${who}`, "-c", `user.email=${who.toLowerCase()}@example.com`, "commit", "-qm", msg); };
  git("init", "-q", "-b", "main"); git("config", "commit.gpgsign", "false");
  write(".github/CODEOWNERS", "# owners\n*       @acme/all\n/lib/   @acme/core  # the core team\nutil.js @tools\n");
  write("lib/core.js", Array.from({ length: 60 }, (_, i) => `export const c${i} = ${i};`).join("\n") + "\n");
  write("lib/deep/util.js", "export const u = 1;\n");
  write("web/a.js", 'import { c0 } from "../lib/core.js";\nexport const a = c0;\n');
  write(".atlas/model.json", JSON.stringify({
    name: "Owners", open: ["world"], ...(owners ? { owners: true } : {}),
    root: { id: "world", kind: "world", name: "Owners", children: [
      { id: "app", kind: "system", name: "App", summary: "App", children: [
        { id: "lib", name: "Lib", summary: "Lib", paths: ["lib/**"] },
        { id: "web", name: "Web", summary: "Web", paths: ["web/**"] },
      ] },
    ] },
  }));
  commit("Ana", "start");
  write("web/a.js", 'import { c0 } from "../lib/core.js";\nexport const a = c0 + 1;\n');
  commit("Ben", "tweak");
  return repo;
}
const run = (repo) => spawnSync(process.execPath, [build, path.join(repo, ".atlas/model.json"), "--no-source"], { encoding: "utf8" });
const nodesOf = (repo) => new Map(JSON.parse(fs.readFileSync(path.join(repo, ".atlas/atlas.html"), "utf8").match(/const DATA=(.*?)<\/script>/s)[1]).nodes.map((n) => [n.id, n]));

test("owners stay off the page unless the model asks", (t) => {
  const repo = makeRepo(t, false);
  const r = run(repo);
  assert.equal(r.status, 0, r.stderr);
  for (const n of nodesOf(repo).values()) { assert.equal(n.owners, undefined); assert.equal(n.auth, undefined); }
  assert.doesNotMatch(r.stdout, /^owners:/m);
});

test("\"owners\": true reads CODEOWNERS and who changed each file", (t) => {
  const repo = makeRepo(t, true);
  const r = run(repo);
  assert.equal(r.status, 0, r.stderr);
  const N = nodesOf(repo);
  assert.deepEqual(N.get("f:lib/core.js").owners, ["@acme/core"]);
  assert.deepEqual(N.get("f:lib/deep/util.js").owners, ["@tools"]); // unanchored, and the last match wins
  assert.deepEqual(N.get("f:web/a.js").owners, ["@acme/all"]);
  assert.deepEqual(Object.keys(N.get("f:web/a.js").auth).sort(), ["Ana", "Ben"]);
  assert.deepEqual(Object.keys(N.get("f:lib/core.js").auth), ["Ana"]);
  assert.match(r.stdout, /owners: CODEOWNERS covers 3 of 3 files/);
  assert.match(r.stdout, /one person made \(nearly\) every change to:\n    lib\/core\.js  Ana 100%, 61 lines/);
});
