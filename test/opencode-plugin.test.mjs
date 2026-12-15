// The OpenCode plugin records a turn the way the Claude Code hooks do: one snapshot when the prompt is
// admitted, one when the session goes idle, labelled with the typed text. Repos without an atlas are left
// alone, a prompt queued mid-turn does not restart the turn, and subagent sessions are not recorded.
// Loads extensions/opencode.ts directly, so it needs a Node that strips types (22.18+, 23.6+).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { registerHooks } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// @opencode/plugin only exists inside OpenCode. Stand in for it: Plugin.define hands the definition back.
registerHooks({
  resolve: (spec, ctx, next) =>
    spec === "@opencode/plugin"
      ? { url: "data:text/javascript,export const Plugin = { define: (d) => d };", shortCircuit: true }
      : next(spec, ctx),
});

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.ATLAS_NODE = process.execPath;
const { default: plugin } = await import(path.join(root, "extensions", "opencode.ts"));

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

// An event stream like ctx.event.subscribe's. push() resolves once the plugin asks for the next event,
// that is, once it has finished handling this one.
function stream() {
  const queue = [];
  let waiting, handled;
  return {
    push: (ev) => new Promise((done) => {
      handled = done;
      if (waiting) { const w = waiting; waiting = null; w({ value: ev, done: false }); } else queue.push(ev);
    }),
    iterable: {
      [Symbol.asyncIterator]: () => ({
        next() {
          handled?.(); handled = null;
          return queue.length ? Promise.resolve({ value: queue.shift(), done: false }) : new Promise((r) => { waiting = r; });
        },
        return: () => Promise.resolve({ value: undefined, done: true }),
      }),
    },
  };
}

// A stand-in for OpenCode 2.x: runs setup with a fake ctx, then fires prompts and idle events.
async function fakeOpenCode(cwd, { parentID, get } = {}) {
  const prompts = [], subscriptions = [];
  const idle = stream();
  const ctx = {
    location: { directory: cwd },
    session: {
      hook: async (name, fn) => { if (name === "prompt") prompts.push(fn); },
      get: get || (async () => (parentID ? { parentID } : {})),
    },
    event: { subscribe: (opts) => { subscriptions.push(opts.types); return idle.iterable; } },
  };
  const cleanup = await plugin.setup(ctx);
  const message = (sessionID, text) => Promise.all(prompts.map((fn) => fn({ sessionID, prompt: { text } })));
  const idleEvent = (sessionID = "s1") => idle.push({ type: "session.idle", data: { sessionID } });
  return {
    prompts, subscriptions, cleanup, message, idle: idleEvent,
    async turn(text, edit, sessionID = "s1") {
      await message(sessionID, text);
      edit?.();
      await idleEvent(sessionID);
    },
  };
}

const turns = (dir) => {
  const f = path.join(dir, ".git", "atlas", "turns.jsonl");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
};

test("is a V2 plugin: hooks prompts and subscribes to session.idle", async () => {
  assert.equal(plugin.id, "atlas");
  const oc = await fakeOpenCode(os.tmpdir());
  assert.equal(oc.prompts.length, 1);
  assert.deepEqual(oc.subscriptions, [["session.idle"]]);
  assert.equal(typeof oc.cleanup, "function");
});

test("a turn that edits a file is recorded under refs/atlas, labelled with the typed text", async () => {
  const dir = repo(true);
  const oc = await fakeOpenCode(dir);
  await oc.turn("make a 2", () => fs.writeFileSync(path.join(dir, "a.js"), "export const a = 2;\n"));
  const [t, ...rest] = turns(dir);
  assert.equal(rest.length, 0);
  assert.equal(t.prompt, "make a 2");
  assert.equal(t.session, "s1");
  assert.equal(t.agent, "OpenCode"); // the page names the turns row after it
  assert.notEqual(t.a, t.b);
  assert.equal(git(dir, "rev-parse", `refs/atlas/turns/${t.id}/b`), t.b);
  assert.match(git(dir, "diff", "--stat", t.a, t.b), /a\.js/);
  assert.equal(git(dir, "status", "--porcelain", "--", "a.js"), "M a.js"); // the real index is untouched
});

test("a prompt queued mid-turn does not restart the turn", async () => {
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

test("a second prompt during the session lookup does not start a second turn", async () => {
  const dir = repo(true);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let lookups = 0;
  const oc = await fakeOpenCode(dir, { get: async () => { lookups++; await gate; return {}; } });
  const first = oc.message("s1", "first");
  const second = oc.message("s1", "also this");
  release();
  await Promise.all([first, second]);
  fs.writeFileSync(path.join(dir, "a.js"), "export const a = 2;\n");
  await oc.idle();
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

test("a subagent session is not recorded, and its session is not left open", async () => {
  const dir = repo(true);
  const oc = await fakeOpenCode(dir, { parentID: "parent-session" });
  await oc.turn("edit it", () => fs.writeFileSync(path.join(dir, "a.js"), "x\n"));
  assert.deepEqual(turns(dir), []);
});

test("a repo without an atlas is left alone", async () => {
  const dir = repo(false);
  await (await fakeOpenCode(dir)).turn("edit it", () => fs.writeFileSync(path.join(dir, "a.js"), "x\n"));
  assert.equal(fs.existsSync(path.join(dir, ".git", "atlas")), false);
  assert.equal(git(dir, "for-each-ref", "refs/atlas"), "");
});
