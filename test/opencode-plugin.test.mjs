// The OpenCode plugin records a turn the way the Claude Code hooks do: one snapshot when the message is
// sent, one when the session goes idle, labelled with the typed text. Repos without an atlas are left
// alone, a message queued mid-turn does not restart the turn, and subagent sessions are not recorded.
// Loads extensions/opencode.ts directly, so it needs a Node that strips types (22.18+, 23.6+).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.ATLAS_NODE = process.execPath;
const { AtlasPlugin } = await import(path.join(root, "extensions", "opencode.ts"));

const git = (cwd, ...a) => spawnSync("git", ["-C", cwd, ...a], { encoding: "utf8" }).stdout.trim();

function repo(withAtlas) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-opencode-"));
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@example.com");
  git(dir, "config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 1;\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "first");
  if (withAtlas) {
    fs.mkdirSync(path.join(dir, ".atlas"));
    fs.writeFileSync(path.join(dir, ".atlas", "model.json"), JSON.stringify({ name: "t", root: { id: "w", kind: "world", name: "t", children: [{ id: "g", name: "Code", paths: ["**"] }] } }));
    fs.mkdirSync(path.join(dir, ".git", "atlas"), { recursive: true });
    fs.writeFileSync(path.join(dir, ".git", "atlas", "enabled"), ""); // as /atlas leaves it
  }
  return dir;
}

// A stand-in for OpenCode: collects the hooks, then fires them in the order OpenCode does.
async function fakeOpenCode(cwd, parentID) {
  const hooks = await AtlasPlugin({
    directory: cwd,
    worktree: cwd,
    client: { session: { get: async () => ({ data: parentID ? { parentID } : {} }) } },
  });
  const message = (sessionID, text) =>
    hooks["chat.message"]({ sessionID }, { message: {}, parts: [{ type: "text", text }, { type: "text", text: "injected", synthetic: true }] });
  return {
    hooks: Object.keys(hooks),
    message,
    idle: (sessionID = "s1") => hooks.event({ event: { type: "session.idle", properties: { sessionID } } }),
    async turn(text, edit, sessionID = "s1") {
      await message(sessionID, text);
      edit?.();
      await hooks.event({ event: { type: "session.idle", properties: { sessionID } } });
    },
  };
}

const turns = (dir) => {
  const f = path.join(dir, ".git", "atlas", "turns.jsonl");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
};

test("hooks chat.message and event", async () => {
  assert.deepEqual((await fakeOpenCode(os.tmpdir())).hooks.sort(), ["chat.message", "event"]);
});

test("a turn that edits a file is recorded under refs/atlas, labelled with the typed text", async () => {
  const dir = repo(true);
  const oc = await fakeOpenCode(dir);
  await oc.turn("make a 2", () => fs.writeFileSync(path.join(dir, "a.js"), "export const a = 2;\n"));
  const [t, ...rest] = turns(dir);
  assert.equal(rest.length, 0);
  assert.equal(t.prompt, "make a 2"); // the synthetic part is not part of the label
  assert.equal(t.session, "s1");
  assert.equal(t.agent, "OpenCode"); // the page names the turns row after it
  assert.notEqual(t.a, t.b);
  assert.equal(git(dir, "rev-parse", `refs/atlas/turns/${t.id}/b`), t.b);
  assert.match(git(dir, "diff", "--stat", t.a, t.b), /a\.js/);
  assert.equal(git(dir, "status", "--porcelain", "--", "a.js"), "M a.js"); // the real index is untouched
});

test("a message queued mid-turn does not restart the turn", async () => {
  const dir = repo(true);
  const oc = await fakeOpenCode(dir);
  await oc.message("s1", "first");
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 2;\n");
  await oc.message("s1", "also this"); // queued while busy: no fresh snapshot, label stays "first"
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 3;\n");
  assert.deepEqual(turns(dir), []); // nothing recorded until the session goes idle
  await oc.idle();
  const [t, ...rest] = turns(dir);
  assert.equal(rest.length, 0);
  assert.equal(t.prompt, "first");
  assert.match(git(dir, "diff", t.a, t.b), /a = 3/); // both edits are in the one turn
});

test("a second message during the session lookup does not start a second turn", async () => {
  const dir = repo(true);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let lookups = 0;
  const hooks = await AtlasPlugin({
    directory: dir,
    worktree: dir,
    client: {
      session: {
        get: async () => { lookups++; await gate; return { data: {} }; },
      },
    },
  });
  const message = (text) =>
    hooks["chat.message"]({ sessionID: "s1" }, { message: {}, parts: [{ type: "text", text }] });
  const first = message("first");
  const second = message("also this");
  release();
  await Promise.all([first, second]);
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 2;\n");
  await hooks.event({ event: { type: "session.idle", properties: { sessionID: "s1" } } });
  const [t, ...rest] = turns(dir);
  assert.equal(rest.length, 0);
  assert.equal(t.prompt, "first");
  assert.equal(lookups, 1);
});

test("a turn that changes nothing is skipped", async () => {
  const dir = repo(true);
  await (await fakeOpenCode(dir)).turn("what does a.js do?");
  assert.deepEqual(turns(dir), []);
});

test("a subagent session is not recorded", async () => {
  const dir = repo(true);
  await (await fakeOpenCode(dir, "parent-session")).turn("edit it", () => fs.writeFileSync(path.join(dir, "a.js"), "x\n"));
  assert.deepEqual(turns(dir), []);
});

test("a repo without an atlas is left alone", async () => {
  const dir = repo(false);
  await (await fakeOpenCode(dir)).turn("edit it", () => fs.writeFileSync(path.join(dir, "a.js"), "x\n"));
  assert.equal(fs.existsSync(path.join(dir, ".git", "atlas")), false);
  assert.equal(git(dir, "for-each-ref", "refs/atlas"), "");
});
