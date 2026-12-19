#!/usr/bin/env node
// Flow builder: a flow (the meaning: the stages of one path through the code, the order things happen, what each
// step carries) + the code it names (the facts: each box's function bodies) -> one self-contained HTML page.
//
//   node build.mjs <repo>/.atlas/flows/<id>.json [--out dir]
//       writes <dir>/index.html (default <repo>/.atlas/flows/<id>/) and stamp.json, the fingerprint of the code it
//       shows, which tells a later atlas build when the flow is out of date. File paths in the page are relative to
//       the repo, so the same page is the one to publish.
//   node build.mjs <repo> --status
//       lists the repo's flows: built when, published where, and which code refs changed since.
//
// The repo is flow.repo (relative to the flow file), or the folder two above (.atlas/flows/ -> repo).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extract, parseRef } from "./extract.mjs";
import { flowStatus, readFlow } from "./status.mjs";
import { makeRedactor } from "../atlas/redact.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--"));
if (!target) { console.error("usage: node build.mjs <repo>/.atlas/flows/<id>.json [--out dir] | node build.mjs <repo> --status"); process.exit(1); }

if (args.includes("--status")) {
  const repo = path.resolve(target);
  const list = flowStatus(repo);
  if (!list.length) { console.log(`no flows in ${path.join(repo, ".atlas", "flows")}`); process.exit(0); }
  for (const f of list) {
    if (f.error) { console.log(`${f.id}: can't read (${f.error})`); continue; }
    const state = !f.built ? "not built" : f.stale.length ? `OUT OF DATE (${f.stale.length} changed: ${f.stale.join(", ")})` : "current";
    console.log(`${f.id}  "${f.title}"  ${state}${f.built ? `, built ${f.built}` : ""}${f.artifact ? `, ${f.artifact}` : ", not published"}`);
  }
  process.exit(0);
}

const flowPath = path.resolve(target);
const flow = readFlow(flowPath);
const repo = path.resolve(path.dirname(flowPath), (flow.repo || "../..").replace(/^~/, process.env.HOME));
const outArg = args.indexOf("--out");
const outDir = outArg > -1 ? path.resolve(args[outArg + 1]) : path.join(path.dirname(flowPath), flow.id);

// 1. Check the shape: every name used is declared, every edge joins two boxes.
const KINDS = ["entry", "code", "core", "llm", "model", "store", "external", "missing"];
const errors = [], warnings = [];
if (!/^[a-z0-9][a-z0-9-]*$/.test(flow.id)) errors.push(`id "${flow.id}": use lowercase letters, digits and hyphens`);
if (!flow.title) errors.push("title is missing");
if (!Array.isArray(flow.nodes) || !flow.nodes.length) errors.push("nodes is empty");
if (!Array.isArray(flow.edges) || !flow.edges.length) errors.push("edges is empty");
if (errors.length) fail();
const groups = new Map((flow.groups || []).map((g) => [g.id, g]));
const ids = new Set();
for (const n of flow.nodes) {
  if (!n.id) { errors.push(`a node has no id (${n.name || "unnamed"})`); continue; }
  if (ids.has(n.id)) errors.push(`node "${n.id}" is declared twice`);
  ids.add(n.id);
  if (!n.name) errors.push(`node "${n.id}" has no name`);
  if (n.kind && !KINDS.includes(n.kind)) errors.push(`node "${n.id}": kind "${n.kind}" is not one of ${KINDS.join(", ")}`);
  if (n.group && !groups.has(n.group)) errors.push(`node "${n.id}": group "${n.group}" is not declared in groups`);
  if (!n.about) warnings.push(`node "${n.id}" has no "about" (the 1–2 sentences the panel opens with)`);
  if (n.kind !== "missing" && !(n.code || []).length) warnings.push(`node "${n.id}" points at no code`);
  if (n.name && n.name.length > 28) warnings.push(`node "${n.id}": name is long (${n.name.length} chars); boxes read best at 1–3 words`);
}
const seenN = new Set();
flow.edges.forEach((e, i) => {
  const at = `edge ${i + 1}${e.label ? ` (${e.label})` : ""}`;
  if (!ids.has(e.from)) errors.push(`${at}: from "${e.from}" is not a node`);
  if (!ids.has(e.to)) errors.push(`${at}: to "${e.to}" is not a node`);
  if (!e.label) errors.push(`${at}: no label`);
  if (e.style && !["reply", "maybe"].includes(e.style)) errors.push(`${at}: style "${e.style}" is not reply or maybe`);
  if (e.payload == null) warnings.push(`${at}: no payload`);
  if (!e.what) warnings.push(`${at}: no "what" sentence`);
  if (e.n != null && /^\d+$/.test(String(e.n))) { if (seenN.has(String(e.n))) warnings.push(`${at}: number ${e.n} is used twice`); seenN.add(String(e.n)); }
});
const touched = new Set(flow.edges.flatMap((e) => [e.from, e.to]));
for (const n of flow.nodes) if (!touched.has(n.id)) warnings.push(`node "${n.id}" has no edges`);
for (const g of groups.values()) if (!flow.nodes.some((n) => n.group === g.id)) warnings.push(`group "${g.id}" has no nodes`);
if (flow.nodes.length > 30) warnings.push(`${flow.nodes.length} nodes: past about 25 the graph stops reading at a glance; split the flow`);

// 2. The code under each box, secrets masked.
const redact = makeRedactor();
const code = {}, stampRefs = {};
for (const n of flow.nodes) {
  const refs = n.code || [];
  if (!refs.length) continue;
  const c = { files: [], fns: [] };
  for (const ref of refs) {
    const x = extract(repo, ref);
    if (x.error) { errors.push(`node "${n.id}": ${ref}: ${x.error}`); continue; }
    if (!c.files.includes(x.file)) c.files.push(x.file);
    stampRefs[ref] = x.hash;
    if (x.wholeFile) continue;
    c.fns.push({ name: x.name, file: x.file, line: x.line, lines: x.lines, lang: x.lang, code: redact(x.code) });
  }
  code[n.id] = c;
}
const redactText = (v) => (typeof v === "string" ? redact(v) : v == null ? v : JSON.parse(redact(JSON.stringify(v))));
for (const e of flow.edges) e.payload = redactText(e.payload);
if (errors.length) fail();

// 3. The page.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const search = flow.search || `A step-by-step graph of ${flow.title}: each box is a stage of the flow, each numbered arrow a call or reply carrying a payload. Click an arrow for what it carries, a box for what it does and the code behind it, and step through in order with the arrow keys. Boxes can be dragged.`;
const data = {
  id: flow.id, title: flow.title, direction: flow.direction, layout: flow.layout, groupLayout: flow.groupLayout, coreLabel: flow.coreLabel, example: flow.example, footer: flow.footer,
  groups: flow.groups || [], nodes: flow.nodes.map(({ code: _c, ...n }) => n), edges: flow.edges, code,
};
const tpl = fs.readFileSync(path.join(here, "viewer.html"), "utf8");
fs.mkdirSync(outDir, { recursive: true });
const html = tpl.replaceAll("/*__TITLE__*/", () => esc(flow.title)).replace("/*__SEARCH__*/", () => esc(search.slice(0, 600)))
  .replace("/*__FLOW__*/null", () => JSON.stringify(data).replace(/</g, "\\u003c"));
fs.writeFileSync(path.join(outDir, "index.html"), html);
// the fingerprint always sits beside the flow, wherever the page went: it is what --status and atlas read
const stampDir = path.join(path.dirname(flowPath), flow.id);
fs.mkdirSync(stampDir, { recursive: true });
fs.writeFileSync(path.join(stampDir, "stamp.json"), JSON.stringify({ built: new Date().toISOString().slice(0, 16).replace("T", " "), refs: stampRefs }, null, 1) + "\n");

const fns = Object.values(code).reduce((a, c) => a + c.fns.length, 0);
console.log(`${flow.nodes.length} boxes, ${flow.edges.length} steps, ${groups.size} groups, ${fns} functions from ${new Set(Object.values(code).flatMap((c) => c.files)).size} files, ${Math.round(html.length / 1024)} KB${redact.count ? `, ${redact.count} secret-looking values masked` : ""} -> ${path.join(outDir, "index.html")}`);
if (warnings.length) console.log("warnings:\n  " + warnings.join("\n  "));
if (html.length > 2 * 1024 * 1024) console.log("note: the page is over 2 MB; point boxes at fewer or shorter functions");

function fail() {
  console.error("flow not built:\n  " + errors.join("\n  "));
  if (warnings.length) console.error("warnings:\n  " + warnings.join("\n  "));
  process.exit(1);
}
