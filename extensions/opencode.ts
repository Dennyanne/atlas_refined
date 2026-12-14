// OpenCode plugin for Atlas. Does what hooks/hooks.json does for Claude Code: records what each agent turn
// changed (in repos that have .atlas/model.json) and rebuilds the page. All the work stays in turn-hook.mjs.
//   message sent (chat.message) -> `turn-hook.mjs start`, awaited, so the snapshot comes before any edit
//   session idle (session.idle) -> `turn-hook.mjs stop`: the run finished, like Claude's Stop
// Install by symlinking this file into ~/.config/opencode/plugins/atlas.ts and skills/atlas into
// ~/.config/opencode/skills/atlas (see README). Either way the hook path below resolves: through the
// plugin symlink to this repo, or through the skill symlink beside the plugins folder.
import type { Plugin } from "@opencode-ai/plugin";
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

export const AtlasPlugin: Plugin = async ({ client, directory, worktree }) => {
  // worktree is "/" outside a git repo; directory is where OpenCode was started.
  const cwd = worktree && worktree !== "/" ? worktree : directory;
  // Sessions with a turn already open. A message queued while the agent is busy belongs to that turn,
  // so it must not take a fresh snapshot or replace the label.
  const open = new Set<string>();

  return {
    "chat.message": async (input, output) => {
      if (open.has(input.sessionID) || !hasAtlas(cwd)) return;
      open.add(input.sessionID);
      // A subagent session's prompt is not the person's turn; the parent session records the whole thing.
      try {
        const { data } = await client.session.get({ path: { id: input.sessionID } });
        if (data?.parentID) { open.delete(input.sessionID); return; }
      } catch { /* if the lookup fails, record rather than lose the turn */ }
      // The label is what the person typed: the text parts, minus anything OpenCode injected itself.
      const prompt = output.parts
        .filter((p) => p.type === "text" && !p.synthetic)
        .map((p) => p.text)
        .join("\n");
      await run("start", cwd, { cwd, session_id: input.sessionID, prompt, agent: "OpenCode" });
    },

    event: async ({ event }) => {
      if (event.type !== "session.idle") return;
      const sessionID = event.properties.sessionID;
      if (!open.delete(sessionID)) return;
      await run("stop", cwd, { cwd, session_id: sessionID });
    },
  };
};
