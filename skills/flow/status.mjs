// Which flows a repo has, and whether the code under each has changed since its page was built.
// Used by the flow build (--status) and by the atlas build, which shows flows on the boxes they pass through.
import fs from "node:fs";
import path from "node:path";
import { extract, parseRef } from "./extract.mjs";

export const flowsDir = (repo) => path.join(repo, ".atlas", "flows");

export function readFlow(file) {
  const f = JSON.parse(fs.readFileSync(file, "utf8"));
  f.id ||= path.basename(file, ".json");
  return f;
}

export const refsOf = (flow) => flow.nodes.flatMap((n) => (n.code || []).map((ref) => ({ node: n.id, ref })));

// [{ id, title, artifact, file, built, stale: [refs whose code changed or vanished], files: [repo paths] }]
export function flowStatus(repo) {
  const dir = flowsDir(repo);
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort(); } catch { return []; }
  const out = [];
  for (const name of names) {
    let flow;
    try { flow = readFlow(path.join(dir, name)); } catch (e) { out.push({ id: path.basename(name, ".json"), title: name, error: e.message, stale: [], files: [] }); continue; }
    if (!Array.isArray(flow.nodes)) continue;
    let stamp = null;
    try { stamp = JSON.parse(fs.readFileSync(path.join(dir, flow.id, "stamp.json"), "utf8")); } catch {}
    const refs = refsOf(flow);
    const stale = [];
    if (stamp) for (const { ref } of refs) {
      const was = stamp.refs?.[ref];
      if (!was) { stale.push(ref); continue; } // added to the flow since the build
      const now = extract(repo, ref);
      if (now.error || now.hash !== was) stale.push(ref);
    }
    out.push({
      id: flow.id, title: flow.title || flow.id, artifact: flow.artifact || null, file: path.join(".atlas", "flows", name),
      built: stamp?.built || null, stale, files: [...new Set(refs.map((r) => parseRef(r.ref).file))],
    });
  }
  return out;
}
