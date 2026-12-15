// OpenCode plugin for Atlas. Does what hooks/hooks.json does for Claude Code: records what each agent turn
// changed (in repos that have .atlas/model.json) and rebuilds the page. All the work stays in turn-hook.mjs.
//   prompt admitted (session.hook "prompt") -> `turn-hook.mjs start`, awaited, so the snapshot comes before any edit
//   session idle (session.idle event)       -> `turn-hook.mjs stop`: the run finished, like Claude's Stop
// Install by symlinking this file into ~/.config/opencode/plugins/atlas.ts and skills/atlas into
// ~/.config/opencode/skills/atlas (see README). Either way the hook path below resolves: through the
// plugin symlink to this repo, or through the skill symlink beside the plugins folder.
import { Plugin } from "@opencode/plugin";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "turn-hook.mjs");

// A compiled OpenCode binary is not named node or bun, so this usually falls back to PATH. ATLAS_NODE overrides it.
const NODE = process.env.ATLAS_NODE || (/^(node|bun)(\.exe)?$/i.test(path.basename(process.execPath)) ? process.execPath : "node");

// Cheap check before starting a process: is there an atlas in this folder or one above it?
// The hook makes the exact check (the git top level) itself.
function hasAtlas(cwd: string): boolean {
  for (let d = path.resolve(cwd); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, ".atlas", "model.json"))) return true;
    if (path.dirname(d) === d) return false;
  }
}

// The hook prints nothing and always exits 0. Never let it get in the way of the agent.
function run(ev: "start" | "stop", cwd: string, payload: Record<string, unknown>): Promise<void> {
  return new Promise((done) => {
    let p;
    try { p = spawn(NODE, [HOOK, ev], { cwd, stdio: ["pipe", "ignore", "ignore"] }); } catch { return done(); }
    const timer = setTimeout(() => { p.kill(); done(); }, 20_000);
    const end = () => { clearTimeout(timer); done(); };
    p.on("close", end).on("error", end);
    p.stdin.on("error", () => {});
    p.stdin.end(JSON.stringify(payload));
  });
}

export default Plugin.define({
  id: "atlas",
  async setup(ctx) {
    // directory is where OpenCode was started; the hook resolves the exact git top level itself.
    const cwd = ctx.location.directory;
    // Sessions with a turn already open. A message queued while the agent is busy belongs to that turn,
    // so it must not take a fresh snapshot or replace the label.
    const open = new Set<string>();
    const controller = new AbortController();

    await ctx.session.hook("prompt", async (event) => {
      const sessionID = event.sessionID;
      if (open.has(sessionID) || !hasAtlas(cwd)) return;
      // Mark the turn open before the lookup, so a second prompt that arrives meanwhile doesn't start another.
      open.add(sessionID);
      // A subagent session's prompt is not the person's turn; the parent session records the whole thing.
      try {
        const session = await ctx.session.get({ sessionID });
        if (session?.parentID) { open.delete(sessionID); return; }
      } catch { /* if the lookup fails, record rather than lose the turn */ }
      // The V2 prompt hook runs at admission, before skills expand, so this is what the person typed.
      await run("start", cwd, { cwd, session_id: sessionID, prompt: event.prompt.text, agent: "OpenCode" });
    });

    void (async () => {
      for await (const event of ctx.event.subscribe({ types: ["session.idle"], signal: controller.signal })) {
        const sessionID = event.data.sessionID;
        if (!open.delete(sessionID)) continue;
        await run("stop", cwd, { cwd, session_id: sessionID });
      }
    })().catch(() => {});

    return () => controller.abort();
  },
});
