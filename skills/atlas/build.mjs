#!/usr/bin/env node
// Atlas builder: a model (the meaning: boxes, names, which files each group owns) + a scan of the repo (the facts:
// files, imports, outside services) -> one self-contained HTML page.
//
//   node build.mjs <repo>/.atlas/model.json [--out file.html] [--share]
//   --share: the copy to publish. Leaves out the repo's local path (and with it the editor button).
//
// The repo is model.repo (relative to the model file), or the folder above .atlas/. The page goes beside the model.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { makeRedactor } from "./redact.mjs";
import { flowStatus } from "../flow/status.mjs";
import { refinedTemplate } from "./refined/refine.mjs"; // atlas_refined

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const modelPath = args.find((a) => !a.startsWith("--"));
if (!modelPath) { console.error("usage: node build.mjs <model.json> [--out file.html]"); process.exit(1); }
const model = JSON.parse(fs.readFileSync(modelPath, "utf8"));
const modelDir = path.dirname(path.resolve(modelPath));
const repo = path.resolve(modelDir, (model.repo || "..").replace(/^~/, process.env.HOME));
const outArg = args.indexOf("--out");
const out = outArg > -1 ? path.resolve(args[outArg + 1]) : path.join(modelDir, "atlas.html");

const globRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0000/g, ".*") + "$");
const LANG = { ".ts": "js", ".tsx": "js", ".mts": "js", ".cts": "js", ".js": "js", ".jsx": "js", ".mjs": "js", ".cjs": "js", ".java": "jvm", ".kt": "jvm", ".groovy": "jvm", ".cls": "jvm", ".trigger": "jvm", ".py": "py", ".c": "cpp", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".h": "cpp", ".hh": "cpp", ".hpp": "cpp", ".hxx": "cpp", ".ipp": "cpp", ".go": "go", ".rs": "rs", ".php": "php", ".ex": "ex", ".exs": "ex", ".heex": "ex", ".cs": "cs", ".swift": "swift" };
// Salesforce Apex reads like Java. .cls is also LaTeX's class file, so Apex only counts inside classes/ (and triggers/).
const APEX_DIR = { ".cls": "classes", ".trigger": "triggers" };
const isApex = (f) => { const d = APEX_DIR[path.extname(f)]; return !!d && f.split("/").slice(0, -1).includes(d); };
const exts = model.extensions || Object.keys(LANG);
// Build output is skipped by name only outside git: in a git repo, .gitignore says what is output, so a tracked
// scripts/build/ stays on the map. Third-party folders are skipped by name either way.
const OUTPUT = ["dist", "build", "target", "out", ".next", "coverage", "__pycache__", "_build", "deps"];
const THIRD_PARTY = ["node_modules", "venv", ".venv", "site-packages", "vendor", "Pods", "Carthage", ".gradle", "testdata"];
const exclude = (model.exclude || []).map(globRe);

const listed = (() => {
  const r = spawnSync("git", ["-C", repo, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { maxBuffer: 1 << 30 });
  return r.status === 0 ? r.stdout.toString().split("\0").filter((f) => f && fs.lstatSync(path.join(repo, f), { throwIfNoEntry: false })?.isFile()) : null;
})();
const SKIP = listed ? THIRD_PARTY : [...OUTPUT, ...THIRD_PARTY];
const skipped = (rel) => rel.split("/").some((name, i, parts) => {
  const sub = parts.slice(0, i + 1).join("/");
  return name.startsWith(".") || (i < parts.length - 1 && SKIP.includes(name)) || exclude.some((r) => r.test(sub) || (i < parts.length - 1 && r.test(sub + "/")));
});
const repoFiles = listed ? listed.filter((f) => !skipped(f)).sort() : [];
if (!listed) (function walk(dir) {
  const entries = fs.readdirSync(path.join(repo, dir), { withFileTypes: true });
  const dotnet = entries.some((e) => e.name.endsWith(".csproj")); // a .NET project builds into bin/ and obj/ beside it
  for (const e of entries) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.name.startsWith(".") || SKIP.includes(e.name) || (dotnet && (e.name === "bin" || e.name === "obj")) || exclude.some((r) => r.test(rel) || r.test(rel + "/"))) continue;
    if (e.isDirectory()) walk(rel); else repoFiles.push(rel);
  }
})("");

// 1. Files
const manifests = (name) => repoFiles.filter((f) => path.basename(f) === name); // git's list, so ignored output is never read
const packageJsons = manifests("package.json");
const files = repoFiles.filter((rel) => { const name = path.basename(rel); return exts.includes(path.extname(name)) && !name.endsWith(".d.ts") && (!APEX_DIR[path.extname(name)] || isApex(rel)); });
const fileSet = new Set(files);
const src = new Map(files.map((f) => [f, fs.readFileSync(path.join(repo, f), "utf8")]));
const langOf = (f) => (APEX_DIR[path.extname(f)] && !isApex(f) ? undefined : LANG[path.extname(f)]);

// 2. Nodes from the model tree; leaf groups own files by glob (first match in tree order wins)
const nodes = new Map();
const leafRules = [];
(function add(n, parent, depth) {
  if (nodes.has(n.id)) throw new Error(`duplicate id ${n.id}`);
  nodes.set(n.id, { id: n.id, parent, name: n.name, summary: n.summary || "", kind: n.kind || (depth === 1 ? "container" : "group"), depth });
  if (n.paths) leafRules.push({ id: n.id, res: n.paths.map(globRe) });
  if (n.detect) nodes.get(n.id).detect = n.detect;
  if (n.quiet) nodes.get(n.id).quiet = true;
  for (const c of n.children || []) add(c, n.id, depth + 1);
})(model.root, null, 0);
const findModel = (id) => { let hit = null; (function walk(n) { if (n.id === id) hit = n; (n.children || []).forEach(walk); })(model.root); return hit; };
const owner = new Map(), unowned = [];
for (const f of files) {
  const rule = leafRules.find((r) => r.res.some((re) => re.test(f)));
  if (rule) owner.set(f, rule.id); else unowned.push(f);
}

// 3. Imports, per language. Each returns { local: [file], external: [package-ish name] }.
// JS/TS: relative paths, then the "paths" aliases and "baseUrl" of the file's nearest tsconfig.json (or jsconfig.json) and the configs
// it extends, so each app in a monorepo resolves through its own (default "@/" -> repo root), then workspace packages.
// An alias key ending in "*" matches a prefix, any other key only itself; the longest key wins.
// Comments are stripped outside strings only: path keys such as "@app/*" hold "/*".
const readJsonc = (rel) => JSON.parse(fs.readFileSync(path.join(repo, rel), "utf8").replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str ?? "").replace(/,(\s*[}\]])/g, "$1"));
// As tsc reads them: baseUrl is relative to the config that sets it, paths to baseUrl or else to the config that sets them.
function tsOptions(rel, seen = new Set()) {
  if (seen.has(rel)) return null;
  seen.add(rel);
  let ts;
  try { ts = readJsonc(rel); } catch { return null; }
  const dir = path.posix.dirname(rel), o = {}, c = ts.compilerOptions || {};
  for (const e of [].concat(ts.extends || [])) if (String(e).startsWith(".")) Object.assign(o, tsOptions(path.posix.join(dir, /\.json$/.test(e) ? e : e + ".json"), seen));
  if (c.baseUrl !== undefined) o.baseUrl = path.posix.join(dir, c.baseUrl);
  if (c.paths) Object.assign(o, { paths: c.paths, pathsDir: dir });
  return o;
}
const DEFAULT_ALIAS = { key: "@/", wild: true, pre: "", post: "" };
const tsconfigs = new Map(); // folder -> { aliases, baseUrl } of its nearest tsconfig.json or jsconfig.json
function tsconfigFor(dir) {
  if (tsconfigs.has(dir)) return tsconfigs.get(dir);
  // A JavaScript project keeps the same options in jsconfig.json; where a folder has both, tsconfig.json is the one read, as tsc does.
  const o = tsOptions(path.posix.join(dir, "tsconfig.json")) ?? tsOptions(path.posix.join(dir, "jsconfig.json"));
  let cfg;
  if (!o) cfg = dir === "." ? { aliases: [DEFAULT_ALIAS], baseUrl: null } : tsconfigFor(path.posix.dirname(dir));
  else {
    const aliases = Object.entries(o.paths || {}).flatMap(([k, v]) => [].concat(v).map((t) => {
      const target = path.posix.join(o.baseUrl ?? o.pathsDir, String(t)).replace(/^\.\//, "").replace(/^\.$/, ""), star = target.indexOf("*");
      return { key: k.replace(/\*$/, ""), wild: k.endsWith("*"), pre: star < 0 ? target : target.slice(0, star), post: star < 0 ? "" : target.slice(star + 1) };
    }));
    aliases.sort((a, b) => b.key.length - a.key.length);
    // The default goes last: ahead of the tsconfig's own "@/*" it sent every "@/x" to the repo root.
    cfg = { aliases: [...aliases, DEFAULT_ALIAS], baseUrl: o.baseUrl ?? null };
  }
  tsconfigs.set(dir, cfg);
  return cfg;
}
// Salesforce DX: each package directory in sfdx-project.json is one Apex namespace (force-app, 2gp-packages/<name>, …).
let sfdxDirs = [];
try {
  sfdxDirs = JSON.parse(fs.readFileSync(path.join(repo, "sfdx-project.json"), "utf8")).packageDirectories.map((d) => String(d.path).replace(/^\.\//, "").replace(/\/+$/, "").replace(/^\.$/, "")).sort((a, b) => b.length - a.length);
} catch {}
const sfdxRootOf = (f) => sfdxDirs.find((d) => !d || f.startsWith(d + "/")) ?? (f.match(/^(?:(.*?)\/)?main\/default\//) || [])[1] ?? "";
const pickRoot = (list, f) => list && (list.find((x) => x.root === sfdxRootOf(f)) || list[0]).f;
const lwc = new Map(), apexClasses = new Map(); // component name / lowercased class name -> [{ f, root }]
for (const f of files) {
  const m = f.match(/(?:^|\/)lwc\/([^/]+)\/([^/]+)\.(?:js|ts)$/);
  if (m && m[1] === m[2]) (lwc.get(m[1]) || lwc.set(m[1], []).get(m[1])).push({ f, root: sfdxRootOf(f) });
  if (isApex(f) && f.endsWith(".cls")) { const k = path.basename(f, ".cls").toLowerCase(); (apexClasses.get(k) || apexClasses.set(k, []).get(k)).push({ f, root: sfdxRootOf(f) }); }
}
// LWC: "c/fooBar" -> lwc/fooBar/fooBar.js, "@salesforce/apex/[ns.]Class.method" -> Class.cls. Same package root first.
function lwcImport(f, s) {
  let m = s.match(/^c\/(\w+)$/);
  if (m) return pickRoot(lwc.get(m[1]), f);
  m = s.match(/^@salesforce\/apex\/([\w.]+)$/);
  if (m) { const p = m[1].split("."); return pickRoot(apexClasses.get((p.length > 2 ? p[1] : p[0]).toLowerCase()), f); }
  return null;
}
function jsImports(f, text) {
  const specs = [...text.matchAll(/(?:^|\n)\s*(?:import|export)(?!\s+type\b)[^'"`;]*?from\s*['"]([^'"]+)['"]/g), ...text.matchAll(/(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g), ...text.matchAll(/(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const local = [], external = [];
  for (const s of specs) {
    const sf = lwcImport(f, s);
    if (sf) { local.push(sf); continue; }
    const hit = jsTarget(f, s);
    if (hit === null) external.push(s.startsWith("@") ? s.split("/").slice(0, 2).join("/") : s.split("/")[0]);
    else if (hit) local.push(hit);
  }
  return { local, external };
}
// TypeScript ESM imports name the compiled file: "./util.js" for util.ts.
const TS_OF = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };
const fileAt = (base) => ["", ".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js"].map((x) => base + x).find((x) => fileSet.has(x))
  ?? (TS_OF[path.posix.extname(base)] || []).map((x) => base.replace(/\.\w+$/, x)).find((x) => fileSet.has(x));
// The file an import names; "" when it is the repo's own but names no scanned file (a stylesheet, say); null for a package.
function jsTarget(f, s) {
  const dir = path.posix.dirname(f);
  if (s.startsWith(".")) return fileAt(path.posix.normalize(path.posix.join(dir, s))) ?? "";
  const { aliases, baseUrl } = tsconfigFor(dir);
  let ours = false;
  for (const a of aliases) if (a.wild ? s.startsWith(a.key) : s === a.key) {
    const hit = fileAt(path.posix.normalize(a.wild ? a.pre + s.slice(a.key.length) + a.post : a.pre));
    if (hit) return hit;
    ours = true;
  }
  if (baseUrl !== null) { const hit = fileAt(path.posix.normalize(path.posix.join(baseUrl, s))); if (hit) return hit; }
  return packageTarget(s) ?? (ours ? "" : null);
}
// Workspace packages: an import by the name in one of the repo's package.json files goes to that package's source.
const workspace = new Map();
for (const rel of packageJsons) try { const p = readJsonc(rel); if (typeof p.name === "string" && !workspace.has(p.name)) workspace.set(p.name, { dir: path.posix.dirname(rel), p }); } catch {}
const pickExport = (t) => (typeof t === "string" ? t : Array.isArray(t) ? t.map(pickExport).find(Boolean) : t && typeof t === "object" ? pickExport(t.source ?? t.types ?? t.import ?? t.default ?? t.require) : undefined);
function exportOf(exp, key) { // through conditions ("types", "import", …) and "./*" patterns
  if (!exp || typeof exp !== "object" || Array.isArray(exp) || !Object.keys(exp).some((k) => k.startsWith("."))) return key === "." ? pickExport(exp) : undefined;
  if (key in exp) return pickExport(exp[key]);
  for (const [k, v] of Object.entries(exp)) {
    const [pre, post] = k.split("*");
    if (post !== undefined && key.startsWith(pre) && key.endsWith(post) && key.length >= pre.length + post.length) return pickExport(v)?.replace("*", key.slice(pre.length, key.length - post.length));
  }
}
function packageTarget(s) {
  const name = s.startsWith("@") ? s.split("/").slice(0, 2).join("/") : s.split("/")[0], pkg = workspace.get(name);
  if (!pkg) return null;
  const sub = s.slice(name.length + 1), { p, dir } = pkg;
  // Entries usually name build output (dist/x.js, dist/x.d.ts), which isn't scanned: look under src/ too.
  for (const e of [exportOf(p.exports, sub ? "./" + sub : "."), ...(sub ? [] : [p.source, p.types, p.typings, p.module, p.main])]) if (typeof e === "string") {
    const t = e.replace(/^\.\//, "").replace(/\.d\.[mc]?ts$/, "");
    const hit = fileAt(path.posix.join(dir, t)) ?? fileAt(path.posix.join(dir, t.replace(/^(dist|build|lib|out)\//, "src/")));
    if (hit) return hit;
  }
  return fileAt(path.posix.join(dir, "src", sub || "index")) ?? fileAt(path.posix.join(dir, sub || "index")) ?? "";
}
// Java/Kotlin: package + class name index; explicit imports, wildcard imports, and same-package references.
// Apex has no package or import lines: its package is the SFDX root, names are case-insensitive, and triggers
// are left out of the index (nothing refers to a trigger by name).
const jvmPkgOf = (f, text) => (isApex(f) ? "apex:" + sfdxRootOf(f) : (text.match(/^\s*package\s+([\w.]+)/m) || [])[1] || "");
const jvm = new Map(), byPkg = new Map();
for (const f of files) if (langOf(f) === "jvm") {
  if (f.endsWith(".trigger")) continue;
  const pkg = jvmPkgOf(f, src.get(f));
  let cls = path.basename(f).replace(/\.(java|kt|groovy|cls)$/, "");
  if (isApex(f)) cls = cls.toLowerCase();
  else jvm.set(pkg ? `${pkg}.${cls}` : cls, f);
  (byPkg.get(pkg) || byPkg.set(pkg, []).get(pkg)).push({ f, cls });
}
function jvmImports(f, text) {
  const local = new Set(), external = [];
  const pkg = jvmPkgOf(f, text);
  const scan = new Set([pkg]);
  // "as Name" is Kotlin's and Groovy's alias; a comment may follow on the same line
  for (const m of text.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+?)(\.\*)?(?:\s+as\s+\w+)?\s*;?\s*(?:\/[/*].*)?$/gm)) {
    if (m[2]) { if (byPkg.has(m[1])) scan.add(m[1]); else external.push(m[1]); continue; }
    let parts = m[1].split("."), hit = null;
    while (parts.length && !(hit = jvm.get(parts.join(".")))) parts = parts.slice(0, -1);
    if (hit) local.add(hit); else external.push(m[1]);
  }
  // one set of words per file (\w+ splits exactly where \b would), not a regex per class: Apex namespaces get big
  const code = isApex(f) ? text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'/g, " ").toLowerCase() : text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  const words = new Set(code.match(/\w+/g));
  for (const p of scan) for (const { f: g, cls } of byPkg.get(p) || []) if (g !== f && words.has(cls)) local.add(g);
  return { local: [...local], external };
}
// Python: module index from file paths (with or without the src/ folder above a package), absolute and relative imports.
const pyMods = new Map();
for (const f of files) if (langOf(f) === "py") {
  const mod = f.replace(/\.py$/, "").replace(/\/__init__$/, "").split("/").join(".");
  pyMods.set(mod, f);
  // A project in a subfolder (services/api/src/api/...) imports its package from below src/ too.
  const m = mod.match(/^(?:src|lib|app)\.(.+)$/) || mod.match(/\.src\.(.+)$/); if (m && !pyMods.has(m[1])) pyMods.set(m[1], f);
}
function pyImports(f, text) {
  const local = new Set(), external = [];
  const here_ = f.replace(/\.py$/, "").split("/").slice(0, -1);
  const find = (mod) => { let parts = mod.split("."); while (parts.length) { const hit = pyMods.get(parts.join(".")); if (hit) return hit; parts = parts.slice(0, -1); } return null; };
  const abs = (dots, mod) => (dots ? [...here_.slice(0, here_.length - (dots - 1)), ...(mod ? mod.split(".") : [])].join(".") : mod);
  // Names end at the line end unless parenthesized: letting them cross lines swallowed the next import line.
  for (const m of text.matchAll(/^\s*from\s+(\.*)([\w.]*)\s+import\s+(?:\(([^)]*)\)|([\w \t,*]+))/gm)) {
    const base = abs(m[1].length, m[2]);
    let any = false;
    for (const name of (m[3] ?? m[4]).replace(/#.*/g, "").split(",").map((x) => x.trim().split(/\s+/)[0]).filter((x) => x && x !== "*")) { const hit = pyMods.get(base ? `${base}.${name}` : name); if (hit) { local.add(hit); any = true; } }
    if (!any) { const hit = find(base); if (hit) local.add(hit); else if (!m[1]) external.push(m[2].split(".")[0]); }
  }
  for (const m of text.matchAll(/^\s*import\s+([\w., ]+)(?:[#;].*)?$/gm)) for (const mod of m[1].split(",").map((x) => x.trim().split(/\s+/)[0])) {
    const hit = find(mod); if (hit) local.add(hit); else external.push(mod.split(".")[0]);
  }
  return { local: [...local].filter((x) => x !== f), external };
}
// Rust: one module index per Cargo package (src/a/b.rs and src/a/b/mod.rs are <crate>::a::b). `use` trees and inline
// crate:: / super:: / self:: / <workspace crate>:: paths resolve to the deepest module file on the path, and
// `pub use x::*` is followed two levels. `mod` lines make no arrow: they say "contains", not "uses". Not read:
// #[path], modules made by macros, and a [lib] or [[bin]] with its own name or path.
const rsCrates = [];
if (files.some((f) => langOf(f) === "rs")) for (const f of manifests("Cargo.toml")) {
  const m = fs.readFileSync(path.join(repo, f), "utf8").match(/^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m);
  if (m) rsCrates.push({ dir: f.slice(0, -"/Cargo.toml".length), name: m[1].replace(/-/g, "_") });
}
rsCrates.sort((a, b) => b.dir.length - a.dir.length);
const rsCrateOf = (f) => rsCrates.find((c) => !c.dir || f.startsWith(c.dir + "/"));
const rsNames = new Set(rsCrates.map((c) => c.name));
const rsMods = new Map(), rsSelf = new Map(), rsGlobs = new Map(); // module path -> file, file -> module path, module path -> [glob re-export]
for (const f of files) if (langOf(f) === "rs") {
  const c = rsCrateOf(f); if (!c) continue;
  const rel = f.slice(c.dir ? c.dir.length + 1 : 0);
  if (!rel.startsWith("src/") || rel.startsWith("src/bin/")) continue; // tests, benches, examples and extra binaries are crates of their own
  const parts = rel.slice(4).replace(/\.rs$/, "").split("/");
  if (parts[parts.length - 1] === "mod") parts.pop();
  const root = parts.length === 1 && (parts[0] === "lib" || parts[0] === "main");
  if (root) parts.pop();
  const key = [c.name, ...parts].join("::");
  rsSelf.set(f, key);
  // with both lib.rs and main.rs, the library owns the crate name; main.rs still sees its own child modules
  if (!(root && rel === "src/main.rs" && fileSet.has((c.dir ? c.dir + "/" : "") + "src/lib.rs"))) rsMods.set(key, f);
}
const rsStrip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, "");
function rsUseTree(s, pre, out) { // "a::b::{c, d::{e, f}, self}" -> [a,b,c] [a,b,d,e] [a,b,d,f] [a,b]
  s = s.trim();
  const br = s.indexOf("{");
  if (br < 0) {
    const p = s.replace(/\s+as\s+\w+$/, "").split("::").map((x) => x.trim()).filter((x) => x && x !== "*");
    if (p[p.length - 1] === "self" && pre.length) p.pop();
    out.push([...pre, ...p]); return;
  }
  const head = [...pre, ...s.slice(0, br).split("::").map((x) => x.trim()).filter(Boolean)];
  let d = 0, cur = "";
  for (const ch of s.slice(br + 1, s.lastIndexOf("}")) + ",") {
    if (ch === "{") d++; if (ch === "}") d--;
    if (ch === "," && d === 0) { if (cur.trim()) rsUseTree(cur, head, out); cur = ""; } else cur += ch;
  }
}
for (const [f, key] of rsSelf) {
  const g = [...rsStrip(src.get(f)).matchAll(/\bpub\s+use\s+([\w:]+)::\*\s*;/g)].map((m) => m[1].split("::"));
  if (g.length && rsMods.get(key) === f) rsGlobs.set(key, g);
}
const RS_ROOTS = new Set(["crate", "self", "super"]);
function rsResolve(segs, f, depth = 0) { // -> { file } | { ext: crate name } | {}
  const c = rsCrateOf(f), self = rsSelf.get(f), rest = segs.slice(), first = rest[0];
  let base, byName = false;
  if (first === "crate") { base = self && [c.name]; rest.shift(); }
  else if (first === "self") { base = self && self.split("::"); rest.shift(); }
  else if (first === "super") { base = self && self.split("::"); while (rest[0] === "super") { rest.shift(); if (base) base.pop(); } }
  else if (self && rsMods.has(`${self}::${first}`)) base = self.split("::"); // a child module, named without self::
  else if (rsNames.has(first)) { base = [first]; byName = true; rest.shift(); }
  else return { ext: first };
  if (!base || !base.length || !rsMods.has(base.join("::"))) return {};
  let key = base.join("::");
  for (let i = 0; i < rest.length; i++) {
    if (rsMods.has(`${key}::${rest[i]}`)) { key += "::" + rest[i]; continue; }
    const from = rsMods.get(key);
    if (depth < 2) for (const g of rsGlobs.get(key) || []) {
      const r = rsResolve([...(RS_ROOTS.has(g[0]) || rsNames.has(g[0]) ? g : ["self", ...g]), ...rest.slice(i)], from, depth + 1);
      if (r.file && r.file !== from) return r;
    }
    break;
  }
  const hit = rsMods.get(key);
  if (!hit || hit === f) return {};
  if (!byName && !key.includes("::")) return {}; // crate::Thing: an item of the crate root, not a module
  return { file: hit };
}
function rsImports(f, text) {
  const local = new Set(), external = new Set(), code = rsStrip(text), paths = [], self = rsSelf.get(f);
  for (const m of code.matchAll(/\buse\s+([^;]+);/g)) rsUseTree(m[1], [], paths);
  for (const m of code.matchAll(/\bextern\s+crate\s+(\w+)/g)) paths.push([m[1]]);
  for (const m of code.matchAll(/(?<![\w:])([a-z_][a-z0-9_]*)((?:::[A-Za-z_]\w*)+)/g)) if (RS_ROOTS.has(m[1]) || rsNames.has(m[1]) || (self && rsMods.has(`${self}::${m[1]}`))) paths.push([m[1], ...m[2].split("::").filter(Boolean)]);
  for (const p of paths) {
    if (!p.length) continue;
    const r = rsResolve(p, f);
    if (r.file) local.add(r.file); else if (r.ext && !/^(std|core|alloc)$/.test(r.ext) && /^[a-z_]/.test(r.ext)) external.add(r.ext);
  }
  return { local: [...local], external: [...external] };
}
// C/C++: #include, resolved the way the compiler does. A quoted include looks next to the including file
// first, then the include roots; an angle include only looks at the roots. "include" and "src" cover the usual
// layout (<project/thing.h> living in include/project/thing.h); override with "includeRoots" in the model.
const cppRoots = (model.includeRoots || ["", "include", "src"]).map((r) => r.replace(/\/+$/, ""));
function cppImports(f, text) {
  const local = new Set(), external = [];
  for (const m of text.matchAll(/^[ \t]*#[ \t]*include[ \t]*(?:"([^"]+)"|<([^>]+)>)/gm)) {
    const spec = m[1] ?? m[2];
    const bases = m[1] ? [path.posix.join(path.posix.dirname(f), spec)] : [];
    for (const r of cppRoots) bases.push(r ? `${r}/${spec}` : spec);
    const hit = bases.map((b) => path.posix.normalize(b)).find((b) => fileSet.has(b));
    if (hit) { if (hit !== f) local.add(hit); } else external.push(spec.split("/")[0]);
  }
  return { local: [...local], external };
}
// Go: a package is a folder, and go.mod gives the module path, so an import path names a folder in the repo.
// A file links to the files of an imported package that declare the names it uses (alias.Name), and to the files of
// its own package whose top-level names it uses. Methods aren't indexed: they're reached through values, not names.
const goFiles = files.filter((f) => langOf(f) === "go");
const goMods = []; // { mod, dir }
if (goFiles.length) for (const f of manifests("go.mod")) {
  const m = fs.readFileSync(path.join(repo, f), "utf8").match(/^module\s+"?([^\s"]+)"?/m);
  if (m) goMods.push({ mod: m[1], dir: f.slice(0, -"/go.mod".length) });
}
const goCode = (text) => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|`[^`]*`|'(?:\\.|[^'\\\n])*'/g, " ");
function goNames(code) { // top-level funcs, types, vars and consts, including those in ( … ) blocks
  const names = new Set(), add = (list) => list.split(",").map((x) => x.trim()).forEach((x) => x && x !== "_" && names.add(x));
  for (const m of code.matchAll(/^func\s+(\w+)/gm)) if (m[1] !== "init" && m[1] !== "main") names.add(m[1]);
  for (const m of code.matchAll(/^(?:type|var|const)\s+(\w+(?:\s*,\s*\w+)*)/gm)) add(m[1]);
  for (const m of code.matchAll(/^(?:type|var|const)\s*\(([\s\S]*?)^\)/gm)) for (const l of m[1].matchAll(/^\t(\w+(?:\s*,\s*\w+)*)/gm)) add(l[1]);
  return names;
}
const goPkgs = new Map(); // folder -> [{ f, dir, pkg, names, init }]
for (const f of goFiles) {
  const code = goCode(src.get(f)), dir = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "";
  const info = { f, dir, pkg: (code.match(/^package\s+(\w+)/m) || [])[1] || "", names: goNames(code), init: /^func\s+init\s*\(/m.test(code) };
  (goPkgs.get(dir) || goPkgs.set(dir, []).get(dir)).push(info);
}
const goDirOf = (imp) => { // the repo folder an import path names, by the longest matching module path
  let best = null;
  for (const m of goMods) if ((imp === m.mod || imp.startsWith(m.mod + "/")) && (!best || m.mod.length > best.mod.length)) best = m;
  return best ? [best.dir, imp.slice(best.mod.length + 1)].filter(Boolean).join("/") : null;
};
function goImports(f, text) {
  // from the text given, not the index: history scans old versions of files, some no longer in the tree
  const code = goCode(text), me = { dir: f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "", pkg: (code.match(/^package\s+(\w+)/m) || [])[1] || "" };
  const local = new Set(), external = [], specs = [];
  const head = text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  for (const m of head.matchAll(/^import\s*\(([^)]*)\)/gm)) for (const s of m[1].matchAll(/^\s*([\w.]+\s+)?"([^"]+)"/gm)) specs.push([s[1]?.trim(), s[2]]);
  for (const m of head.matchAll(/^import\s+([\w.]+\s+)?"([^"]+)"/gm)) specs.push([m[1]?.trim(), m[2]]);
  const words = new Set(code.match(/\w+/g)), sel = new Map();
  for (const m of code.matchAll(/\b(\w+)\.(\w+)/g)) (sel.get(m[1]) || sel.set(m[1], new Set()).get(m[1])).add(m[2]);
  for (const [alias, imp] of specs) {
    const dir = goDirOf(imp), pkg = dir === null ? [] : (goPkgs.get(dir) || []).filter((x) => !x.f.endsWith("_test.go"));
    if (!pkg.length) { if (dir === null) external.push(imp); continue; }
    const used = alias === "." ? words : sel.get(alias || pkg[0].pkg) || new Set();
    let hit = alias === "_" ? pkg.filter((x) => x.init) : pkg.filter((x) => [...x.names].some((n) => used.has(n)));
    if (!hit.length) hit = pkg; // the import is real even when no name is matched
    for (const x of hit) local.add(x.f);
  }
  for (const x of goPkgs.get(me.dir) || []) if (x.f !== f && x.pkg === me.pkg && [...x.names].some((n) => words.has(n))) local.add(x.f);
  return { local: [...local].filter((x) => x !== f), external };
}
// PHP: an index of the classes, interfaces, traits and enums each file declares, by fully qualified name (lowercased:
// PHP ignores the case of a class name). A file reaches them through `use` lines, by bare name inside its own namespace
// (which needs no `use`), by a name relative to the namespace or to an alias (`Models\Order`), and by `\Fully\Qualified`
// name. Going by what a file declares rather than by composer.json means PSR-4, classmaps and WordPress's class-foo.php
// all resolve. `require` / `include` of a path held in a string links to that file. Not read: `use function` /
// `use const`, and class names put together at run time.
// Only code names things: comments, strings, heredocs and the HTML outside <?php ... ?> are taken out first, in one pass
// so that a quote inside a comment (or a "//" inside a string) can't open the wrong one.
const PHP_OPEN = /<\?(?:php\b|=)/i;
const PHP_SKIP = /\/\*[\s\S]*?\*\/|(?:\/\/|#(?!\[))[^\n]*?(?=\?>|\n|$)|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|<<<[ \t]*(['"]?)(\w+)\1\r?\n[\s\S]*?\n[ \t]*\2\b|\?>[\s\S]*?(?:<\?(?:[pP][hH][pP]\b|=)|$)/g;
function phpCode(text, keepStrings) {
  const open = text.search(PHP_OPEN);
  if (open < 0) return ""; // a template with no PHP in it
  return text.slice(open).replace(PHP_SKIP, (m) => (m[0] === "'" || m[0] === '"' ? (keepStrings ? m : "''") : m[0] === "<" ? "''" : " "));
}
// A file can hold several namespaces, each with its own `use` lines: one { ns, code } per `namespace` statement.
function phpBlocks(code) {
  const blocks = [{ ns: "", from: 0 }];
  for (const m of code.matchAll(/(?<![\w$\\])(?<!->)(?<!::)namespace(?:\s+([a-z_][\w\\]*)\s*[;{]|\s*\{)/gi)) blocks.push({ ns: m[1] || "", from: m.index + m[0].length, end: m.index });
  return blocks.map((b, i) => ({ ns: b.ns, code: code.slice(b.from, blocks[i + 1]?.end) }));
}
const PHP_DECL = /(?<![\w$\\])(?<!->)(?<!::)(?:class|interface|trait|enum)\s+(?!(?:extends|implements)\b)(\w+)/gi; // not `new class extends Foo`
const PHP_USE = /(?<![\w$\\])use\s+([^;()]+);/gi;
const php = new Map(), phpSpaces = new Set(), phpStripped = new Map(); // lowercased name -> { file, name }; every namespace of the repo; file -> its blocks
for (const f of files) if (langOf(f) === "php") {
  const blocks = phpBlocks(phpCode(src.get(f)));
  phpStripped.set(f, blocks);
  for (const { ns, code } of blocks) for (const m of code.matchAll(PHP_DECL)) {
    const key = ((ns ? ns + "\\" : "") + m[1]).toLowerCase();
    // a name declared twice (a stub, a polyfill): the file named after the class is the real one
    if (!php.has(key) || path.basename(f, ".php").toLowerCase() === m[1].toLowerCase()) php.set(key, { file: f, name: m[1] });
    for (let p = ns.toLowerCase(); p; p = p.slice(0, Math.max(p.lastIndexOf("\\"), 0))) phpSpaces.add(p);
  }
}
// Words that stand where a class could (`static $n`, `echo $x`, `self::`, `int $n`) and never are one.
const PHP_WORDS = new Set(("abstract and array as bool break callable case catch class clone const continue declare default do echo else elseif empty enddeclare " +
  "endfor endforeach endif endswitch endwhile eval exit die extends false final finally float fn for foreach function global goto if implements include include_once " +
  "instanceof insteadof int interface isset iterable list match mixed namespace never new null object or parent print private protected public readonly require " +
  "require_once return self static string switch throw trait true try unset use var void while xor yield").split(" "));
// Is the name at `at` written where PHP only takes a class? Told from the code just before it and just after it.
function phpIsClass(code, at, end) {
  const before = code.slice(Math.max(at - 300, 0), at), after = code.slice(end, end + 200);
  return /^\s*::/.test(after) // Foo::bar()
    || /\b(?:new|instanceof)\s+$/i.test(before)
    || /\b(?:extends|implements|use)\s+(?:[\w\\]+\s*,\s*)*$/i.test(before)
    || /\bcatch\s*\([^()$]*$/i.test(before)
    || /^(?:\s*[|&]\s*\\?\w[\w\\]*)*\s+&?(?:\.\.\.)?\$/.test(after) // a parameter or property type: Foo|Bar $x
    || (/\)\s*:\s*\??(?:[\w\\]+\s*[|&]\s*)*$/.test(before) && /\b(?:function|fn)\b[^;{}]*$/i.test(code.slice(Math.max(at - 2000, 0), at))) // a return type, not `f() ? g() : FOO`
    || phpInAttribute(code, at);
}
// #[Foo, Bar( 1 )]: Foo and Bar are classes, although Bar looks like a call. What sits inside their parentheses isn't.
function phpInAttribute(code, at) {
  const open = code.lastIndexOf("#[", at);
  if (open < 0) return false;
  let depth = 0;
  for (let i = open + 1; i < at; i++) {
    if ("([{".includes(code[i])) depth++;
    else if (")]}".includes(code[i]) && !--depth) return false; // the attribute ended before the name
  }
  return depth === 1;
}
function phpImports(f, text) {
  const local = new Set(), external = new Set();
  for (const { ns, code } of src.get(f) === text ? phpStripped.get(f) : phpBlocks(phpCode(text))) {
    const alias = new Map(), full = (name) => (ns ? ns + "\\" : "") + name;
    // Imports come before the first declaration. Past it, `use` pulls a trait into a class, and that name resolves like any other.
    const decl = code.search(new RegExp(PHP_DECL.source, "i")), head = decl < 0 ? code.length : decl;
    for (const m of code.slice(0, head).matchAll(PHP_USE)) {
      if (/^(function|const)\s/i.test(m[1])) continue;
      const group = m[1].match(/^\\?([\w\\]+?)\\?\s*\{([^}]*)\}/); // use A\B\{C, D as E};
      const clauses = group ? group[2].split(",").map((x) => x.trim()).filter((x) => x && !/^(function|const)\s/i.test(x)).map((x) => `${group[1]}\\${x}`) : m[1].split(",");
      for (const c of clauses) {
        const [path_, as] = c.trim().split(/\s+as\s+/i), name = path_.replace(/^\\/, "");
        if (!/^[\w\\]+$/.test(name)) continue;
        alias.set((as || name.slice(name.lastIndexOf("\\") + 1)).toLowerCase(), name);
        const hit = php.get(name.toLowerCase());
        if (hit) local.add(hit.file); else if (!phpSpaces.has(name.toLowerCase())) external.add(name); // `use App\Models;` imports a namespace of ours
      }
    }
    // Every other name in the code. A member (->name, ::NAME) or a variable is never a class.
    const rest = code.slice(0, head).replace(PHP_USE, (m) => " ".repeat(m.length)) + code.slice(head);
    for (const m of rest.matchAll(/(?<![\w$\\])(?<!->)(?<!::)\\?[A-Za-z_]\w*(?:\\[A-Za-z_]\w*)*/g)) {
      const raw = m[0], abs = raw[0] === "\\", cut = raw.indexOf("\\", 1), first = (cut < 0 ? raw : raw.slice(0, cut)).toLowerCase();
      const here = first === "namespace" && cut > 0; // namespace\Foo: this namespace, whatever the aliases
      if (!abs && !here && PHP_WORDS.has(first)) continue;
      const end = m.index + raw.length, aliased = !abs && alias.has(first);
      const name = abs ? raw.slice(1) : here ? full(raw.slice(cut + 1)) : aliased ? alias.get(first) + (cut < 0 ? "" : raw.slice(cut)) : full(raw);
      const hit = php.get(name.toLowerCase());
      if (hit ? hit.file === f || local.has(hit.file) : phpSpaces.has(name.toLowerCase())) continue;
      const isClass = phpIsClass(rest, m.index, end);
      if (hit) {
        // Elsewhere, a call `Foo(`, a named argument `Foo:`, a constant `FOO =`, a method or an enum case share names with
        // classes. What is left is taken for the class only if spelled like it: `ORDER` is a constant, not the class Order.
        const other = /^\s*(?:\(|:(?!:)|=(?![=>]))/.test(rest.slice(end, end + 20)) || /\b(?:function|fn|const|case)\s+&?$/i.test(rest.slice(Math.max(m.index - 20, 0), m.index));
        if (isClass || (!other && name.slice(name.lastIndexOf("\\") + 1) === hit.name)) local.add(hit.file);
      }
      // Someone else's, with or without a leading backslash: new \WP_Error, WP_Error::X. Not \strlen( or \WP_DEBUG.
      else if (isClass) external.add(abs || aliased || here ? name : raw);
    }
  }
  // require __DIR__ . '/inc/setup.php': next to this file first, then in each folder above it
  for (const m of phpCode(text, true).matchAll(/(?<![\w$\\])(?<!->)(?<!::)(?:require|include)(?:_once)?\b[^;]*?['"]\/?([^'"\n]+\.php)['"]/gi)) {
    for (let d = path.posix.dirname(f); ; d = path.posix.dirname(d)) {
      const t = path.posix.normalize(path.posix.join(d, m[1]));
      if (fileSet.has(t)) { local.add(t); break; }
      if (d === ".") break;
    }
  }
  local.delete(f);
  return { local: [...local], external: [...external] };
}
// Elixir: a module is named by its defmodule, not its path. Every module name in the code (alias, import, use,
// %Struct{}, Mod.fun) is expanded through the file's aliases and links to the file that defines it, the longest
// known prefix winning (never a bare root like `MyApp` unless the code names it). Strings, comments and docs are
// skipped. In HEEx (.heex files and ~H) only remote component tags (<MyAppWeb.Nav.bar>) and {…} / <%= %> code count;
// a module links to its colocated foo.html.heex and to the templates its embed_templates names.
// Not read: modules made by macros, aliases inside quote, and <.local> components (they come in through `use`).
const exMods = new Map(), exRoots = new Set();
const exModRe = /^([ \t]*)defmodule\s+([A-Z]\w*(?:\.[A-Z]\w*)*)/gm;
// A nested module lives under the module open around it, found by indent as `mix format` writes it. Strings, docs,
// comments and `quote do` bodies are blanked first (same length, so positions still match the text): a @moduledoc
// that shows `defmodule App.Repo` defines nothing.
const exModsIn = (text) => {
  const out = [], open = [];
  for (const m of exNoQuote(exStrip(text, true)).matchAll(exModRe)) {
    while (open.length && open.at(-1).indent >= m[1].length) open.pop();
    const top = open.at(-1)?.name, name = top && !m[2].startsWith(top + ".") ? `${top}.${m[2]}` : m[2];
    open.push({ indent: m[1].length, name }); out.push({ name, at: m.index });
  }
  return out;
};
function exNoQuote(code) { // `quote do … end` blanked, line by line, up to the `end` at the same indent
  let skip = null;
  return code.split("\n").map((l) => {
    const indent = l.match(/^\s*/)[0];
    if (skip !== null) {
      if (indent === skip && /^end\b/.test(l.trim())) { skip = null; return " ".repeat(l.length); }
      if (!l.trim() || indent.length > skip.length) return " ".repeat(l.length);
      skip = null;
    }
    if (/\bquote\b[^\n]*\bdo\s*$/.test(l)) skip = indent;
    return l;
  }).join("\n");
}
function exSkip(text, i, close, interp) { // from just inside a string to just past its close
  while (i < text.length) {
    if (text[i] === "\\") { i += 2; continue; }
    if (text.startsWith(close, i)) return i + close.length;
    if (interp && text[i] === "#" && text[i + 1] === "{") { i = exCodeEnd(text, i + 2); continue; }
    i++;
  }
  return -1;
}
function exCodeEnd(text, i) { // just past the } that closes #{… or {…, skipping strings inside
  for (let d = 1; i < text.length; i++) {
    if (text[i] === '"') { const tri = text.startsWith('"""', i), e = exSkip(text, i + (tri ? 3 : 1), tri ? '"""' : '"', true); if (e < 0) return text.length; i = e - 1; continue; }
    if (text[i] === "{") d++; else if (text[i] === "}" && --d === 0) return i + 1;
  }
  return text.length;
}
const EX_CLOSE = { "(": ")", "[": "]", "{": "}", "<": ">" };
for (const f of files) if (langOf(f) === "ex" && !f.endsWith(".heex"))
  for (const { name } of exModsIn(src.get(f))) { if (!exMods.has(name)) exMods.set(name, f); exRoots.add(name.split(".")[0]); }
// With keep, everything blanked turns into spaces (newlines kept), so the result lines up with the text.
function blank(s) { return s.replace(/[^\n]/g, " "); }
function exStrip(text, keep = false) { // the code with strings, sigils and comments blanked; ~H bodies reduced to the code they hold
  let out = "";
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === "#") { const e = text.indexOf("\n", i), j = e < 0 ? text.length : e; if (keep) out += blank(text.slice(i, j)); i = j; continue; }
    if (c === "?" && !/\w/.test(text[i - 1] || "")) { const j = Math.min(text.length, i + (text[i + 1] === "\\" ? 3 : 2)); out += keep ? blank(text.slice(i, j)) : " "; i = j; continue; } // ?a, ?"
    const sig = c === "~" && text.slice(i + 1).match(/^([a-z]|[A-Z][A-Z0-9]*)/);
    if (sig && !/^["'\/|(\[{<]$/.test(text[i + 1 + sig[1].length] || "")) { out += c; i++; continue; } // ~~~x, or ~ at the end: not a sigil
    if (sig || c === '"' || c === "'") {
      const at = sig ? i + 1 + sig[1].length : i, q = text[at];
      const tri = text.startsWith(q.repeat(3), at), close = tri ? q.repeat(3) : EX_CLOSE[q] || q;
      const interp = !sig || /^[a-z]/.test(sig[1]), end = exSkip(text, at + close.length, close, interp);
      if (end < 0) { out += c; i++; continue; }
      if (keep) { let j = end; while (/[a-zA-Z]/.test(text[j] || "")) j++; out += blank(text.slice(i, j)); i = j; continue; }
      const body = text.slice(at + close.length, end - close.length);
      if (sig && sig[1] === "H") out += ` ${heexCode(body)} `;
      else { out += ' "" '; if (interp) for (let j = body.indexOf("#{"); j >= 0; j = body.indexOf("#{", j)) { const e = exCodeEnd(body, j + 2); out += ` ${exStrip(body.slice(j + 2, e - 1))} `; j = e; } }
      for (i = end; /[a-zA-Z]/.test(text[i] || ""); ) i++; // sigil modifiers
      continue;
    }
    out += c; i++;
  }
  return out;
}
function heexCode(body) {
  body = body.replace(/<%!--[\s\S]*?--%>|<!--[\s\S]*?-->/g, "");
  const parts = [...body.matchAll(/<\/?([A-Z]\w*(?:\.[A-Z]\w*)*)\.[a-z_]\w*/g)].map((m) => m[1]);
  for (const m of body.matchAll(/<%=?([\s\S]*?)%>/g)) parts.push(exStrip(m[1]));
  for (let i = body.indexOf("{"); i >= 0; i = body.indexOf("{", i)) { const e = exCodeEnd(body, i + 1); parts.push(exStrip(body.slice(i + 1, e - 1))); i = e; }
  return parts.join(" ");
}
function exScope(code) { // the module a file defines first, and a function that expands its aliases
  const me = (code.match(/\bdefmodule\s+([A-Z][\w.]*)/) || [])[1] || "", aliases = new Map();
  const expand = (name) => { const [h, ...rest] = name.split("."); return [h === "__MODULE__" ? me : aliases.get(h) || h, ...rest].join("."); };
  for (const m of code.matchAll(/\balias\(?\s*((?:__MODULE__|[A-Z]\w*)(?:\.[A-Z]\w*)*)(?:\.\{([^}]*)\}|\s*,\s*as:\s*([A-Z]\w*))?/g)) {
    const base = expand(m[1]);
    if (m[2]) for (const x of m[2].split(",").map((s) => s.trim()).filter(Boolean)) aliases.set(x.split(".").pop(), `${base}.${x}`);
    else aliases.set(m[3] || base.split(".").pop(), base);
  }
  return { me, expand };
}
const exFind = (name) => { // the file of the longest known prefix, never falling back to a bare root
  const parts = name.split(".");
  for (let n = parts.length; n >= Math.min(2, parts.length); n--) { const hit = exMods.get(parts.slice(0, n).join(".")); if (hit) return hit; }
  return null;
};
function exTemplatesOf(f, text) { // its colocated foo.html.heex and the templates its embed_templates names
  const dir = path.posix.dirname(f), twin = f.replace(/\.exs?$/, ".html.heex"), out = fileSet.has(twin) ? [twin] : [];
  for (const m of text.matchAll(/\bembed_templates\(?\s*"([^"]+)"/g)) {
    const re = globRe(path.posix.normalize(`${dir}/${m[1]}`));
    for (const g of files) if (g.endsWith(".heex") && re.test(g.replace(/\.heex$/, "").replace(/\.\w+$/, ""))) out.push(g);
  }
  return out;
}
const heexHost = new Map(); // template -> the module file that renders it, whose aliases its names go through
for (const f of files) if (langOf(f) === "ex" && !f.endsWith(".heex")) for (const g of exTemplatesOf(f, src.get(f))) if (!heexHost.has(g)) heexHost.set(g, f);
function exImports(f, text) {
  const local = new Set(), external = new Set(), heex = f.endsWith(".heex"), host = heex && heexHost.get(f);
  const code = heex ? heexCode(text) : exStrip(text), { expand } = exScope(host ? exStrip(src.get(host)) : code);
  // the A in `alias A.{B, C}` is a prefix, not a use of A
  for (const m of code.replace(/(?:__MODULE__|[A-Z]\w*)(?:\.[A-Z]\w*)*\.\{/g, "{").matchAll(/(?<![\w.:@])(?:__MODULE__|[A-Z]\w*)(?:\.[A-Z]\w*)*/g)) {
    const name = expand(m[0]), hit = exFind(name);
    if (hit) local.add(hit); else if (name !== "__MODULE__") external.add(name.split(".")[0]); // Stripe.Charge is Stripe's even beside a local Stripe.Mock
  }
  if (!heex) for (const g of exTemplatesOf(f, text)) local.add(g);
  return { local: [...local].filter((x) => x !== f), external: [...external] };
}
// C#: an index of the types each file declares (class, struct, interface, record, enum, delegate), by full name (the
// namespace, then any type around it) and generic arity, so Result and Result<T> are told apart. A partial type keeps
// every file it is written in; a `file class` is only its own file's. A file reaches a type by bare name in the types it
// declares, its own namespace and the ones above it, through `using` lines (relative to the namespace they sit in),
// aliases and `using static`, through global usings (`global using` in the project's code, <Using> in its .csproj and
// in the nearest Directory.Build.props), and by qualified name (`Billing.Invoice`, `global::Shop.Money`). `[Audit]`
// finds AuditAttribute. An extension method links a file that calls `.AddShop(` with a fitting number of arguments
// through a namespace it imports.
// Only code names things: comments, preprocessor lines and strings (regular, verbatim, raw; interpolated ones keep the
// code in their holes) are taken out first, in one pass, and only the first branch of an #if is read. A member
// (`x.Order`), a call (`Order()`), a named argument or property pattern (`Order: 1`), an assignment (`Order = 1`), a
// value in an expression (`return Order;`, `Order > 0`), a declared name (`int Order;`) and an enum member are not types.
// Outside: a `using` of a namespace the repo doesn't own (none of its types, or declared outside every project's root
// namespace, as `Microsoft.Extensions.DependencyInjection` often is), and an unknown qualified type (`new Stripe.Charge()`),
// named as written. Not read: razor/cshtml, source generators, C# 14 `extension` blocks, nested types reached through a
// base class, attributes on lambdas.
const CS_STR = /(\$*)(@?)(\$*)"/y;
// From a quote (or the $ and @ before it) to just past the closing quote. Holes are the code of interpolated strings.
function csString(text, i) {
  CS_STR.lastIndex = i;
  const m = CS_STR.exec(text);
  if (!m) return null;
  const n = text.length, dollars = m[1].length + m[3].length, verbatim = !!m[2], at = i + m[0].length - 1, holes = [];
  let q = 0;
  while (text[at + q] === '"') q++;
  if (q === 2) return { end: at + 2, holes, body: "" }; // ""
  let j = at + q, body = "";
  if (q >= 3) { // raw: closes on as many quotes as it opened with; holes open on as many braces as there are $
    const close = '"'.repeat(q), open = "{".repeat(Math.max(dollars, 1));
    while (j < n && !text.startsWith(close, j)) {
      if (dollars && text.startsWith(open, j)) {
        let r = 0; while (text[j + r] === "{") r++;
        const e = csHoleEnd(text, j + r);
        holes.push({ from: j + r, to: e });
        j = e; for (let k = 0; k < dollars && text[j] === "}"; k++) j++;
        continue;
      }
      body += text[j++];
    }
    return { end: Math.min(j + q, n), holes, body };
  }
  while (j < n) {
    const c = text[j];
    if (c === "\\" && !verbatim) { body += text.slice(j, j + 2); j += 2; continue; }
    if (c === '"') { if (verbatim && text[j + 1] === '"') { body += '"'; j += 2; continue; } return { end: j + 1, holes, body }; }
    if (dollars && (c === "{" || c === "}") && text[j + 1] === c) { body += c; j += 2; continue; } // {{ and }} are text
    if (dollars && c === "{") { const e = csHoleEnd(text, j + 1); holes.push({ from: j + 1, to: e }); j = e + 1; continue; }
    if (c === "\n" && !verbatim) break; // a regular string can't cross a line
    body += c; j++;
  }
  return { end: Math.min(j, n), holes, body };
}
function csHoleEnd(text, i) { // the } that closes a hole, past strings and chars inside it
  for (let d = 1; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || ((c === "$" || c === "@") && /^[$@]*"/.test(text.slice(i, i + 4)))) { const s = csString(text, i); if (s) { i = s.end - 1; continue; } }
    if (c === "'") { const e = csCharEnd(text, i); if (e) { i = e - 1; continue; } }
    if (c === "{") d++; else if (c === "}" && --d === 0) return i;
  }
  return text.length;
}
function csCharEnd(text, i) { // just past 'x', '\'', '\u0041'; 0 when it isn't a char literal
  const j = text[i + 1] === "\\" ? text.indexOf("'", i + 3) : text[i + 2] === "'" ? i + 2 : -1;
  return j > i && j - i <= 12 ? j + 1 : 0;
}
// Only the first branch of each #if is kept: two branches that each open `class A : B {` would leave a brace unclosed.
function csIfFirst(text) {
  if (!text.includes("#")) return text;
  const stack = [];
  let skip = false;
  return text.split("\n").map((l) => {
    const d = l.match(/^\s*#\s*(if|elif|else|endif)\b/);
    if (d) {
      if (d[1] === "if") stack.push(skip);
      else if (d[1] === "endif") skip = stack.length ? stack.pop() : false;
      else if (stack.length) skip = true;
      return l;
    }
    return skip ? "" : l;
  }).join("\n");
}
// The code with comments, preprocessor lines and strings taken out (a string leaves "" and the code of its holes),
// and the text of the strings, for SQL.
function csScan(text) {
  let code = "";
  const strings = [], n = text.length;
  for (let i = 0; i < n; ) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") { const e = text.indexOf("\n", i); i = e < 0 ? n : e; code += " "; continue; }
    if (c === "/" && text[i + 1] === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; code += " "; continue; }
    if (c === "#" && /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", i - 1) + 1, i))) { const e = text.indexOf("\n", i); i = e < 0 ? n : e; continue; } // #if, #region, #nullable
    if (c === "'") { const e = csCharEnd(text, i); if (e) { code += "' '"; i = e; continue; } }
    if (c === '"' || c === "$" || c === "@") {
      const s = csString(text, i);
      if (s) {
        strings.push(s.body);
        code += '""';
        for (const h of s.holes) { const inner = csScan(text.slice(h.from, h.to)); code += ` (${inner.code}) `; strings.push(...inner.strings); }
        i = s.end;
        continue;
      }
    }
    code += c; i++;
  }
  return { code, strings };
}
const CS_TYPE_WORDS = new Set(["class", "struct", "interface", "record", "enum", "delegate", "namespace"]);
// Words before a name that aren't its type: modifiers and keywords. After any other word the name is being declared.
const CS_NOT_TYPE = new Set(("abstract as async await base case checked class const default delegate do else enum event explicit extern file fixed goto " +
  "implicit in interface internal is lock namespace new not operator or and out override params partial private protected public readonly record ref " +
  "required return scoped sealed sizeof static struct switch throw typeof unchecked unsafe using virtual volatile when where with yield nameof").split(" "));
// A type argument list holds names, dots, commas, ?, [] and (tuples): never &, |, +, !, =, ; or braces, so `a < b && c > d`
// isn't one.
const CS_GEN = String.raw`<[^<>;{}=&|+!]*(?:<[^<>;{}=&|+!]*(?:<[^<>;{}=&|+!]*>[^<>;{}=&|+!]*)*>[^<>;{}=&|+!]*)*>`;
const CS_GEN_AT = new RegExp(CS_GEN, "y");
const csBack = (code, gt) => { for (let i = gt, d = 0; i >= 0; i--) { if (code[i] === ">") d++; else if (code[i] === "<" && --d === 0) return i; } return gt; }; // the < of a >
// The arguments between the ( at `open` and its ), split at the commas of that level (not those of Dictionary<K, V>).
function csArgs(code, open) {
  const out = [];
  let d = 0, from = open + 1;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "<") { CS_GEN_AT.lastIndex = i; const g = CS_GEN_AT.exec(code); if (g) { i += g[0].length - 1; continue; } }
    if ("([{".includes(c)) d++;
    else if (")]}".includes(c) && --d === 0) { out.push(code.slice(from, i)); break; }
    else if (c === "," && d === 1) { out.push(code.slice(from, i)); from = i + 1; }
  }
  return out.map((x) => x.trim()).filter((x, i, all) => x || all.length > 1);
}
const csArity = (gen) => { // Pair<int, Dictionary<string, int>> has two
  if (!gen) return 0;
  let d = 0, n = 1;
  for (const c of gen.slice(1, -1)) { if (c === "<" || c === "(" || c === "[") d++; else if (c === ">" || c === ")" || c === "]") d--; else if (c === "," && !d) n++; }
  return n;
};
const CS_DECL = new RegExp(String.raw`\bnamespace\s+((?:global::)?[\w.]+)\s*([;{])|\b(class|struct|interface|record|enum)\s+(?:(?:class|struct)\s+)?@?([A-Za-z_]\w*)\s*(${CS_GEN})?|\bdelegate\s+[^;{}()=]*?\b([A-Za-z_]\w*)\s*(${CS_GEN})?\s*\(|[{};]`, "g");
const CS_USING = /(?<![\w.])(global\s+)?using\s+(static\s+)?(?:@?(\w+)\s*=\s*)?((?:global::)?[\w.]+)\s*(<[^;]*>)?\s*;/g;
const CS_FILE_LOCAL = /(?:^|[^\w.@])file\s+(?:(?:public|internal|static|sealed|abstract|partial|readonly|unsafe|ref)\s+)*$/;
// The members of an enum body: the name after { or each comma of that level, past any attributes. Their values
// (`Big = Limits.Max`) and attributes stay code.
function csEnumMembers(code, from, to, cuts) {
  let d = 0, expect = true;
  for (let i = from + 1; i < to; i++) {
    const c = code[i];
    if (c === "[" && d === 0 && expect) { let k = 0; for (; i < to; i++) { if (code[i] === "[") k++; else if (code[i] === "]" && !--k) break; } continue; }
    if ("([{".includes(c)) d++;
    else if (")]}".includes(c)) d--;
    else if (c === "," && d === 0) expect = true;
    else if (expect && d === 0 && /[A-Za-z_@]/.test(c)) { let e = i; while (e < to && /[\w@]/.test(code[e])) e++; cuts.push([i, e]); i = e - 1; expect = false; }
  }
}
// Where an attribute's name stands: just inside [ or after a comma of that section, past a target (`assembly:`).
// A [ counts only where a statement or member can start, so an indexer (xs[0]) or a collection (= [1, 2]) doesn't.
function csAttrHeads(code) {
  const heads = new Set();
  for (let i = code.indexOf("["); i >= 0; i = code.indexOf("[", i + 1)) {
    let p = i - 1;
    while (p >= 0 && /\s/.test(code[p])) p--;
    if (p >= 0 && !"{};](,".includes(code[p])) continue;
    for (let j = i + 1, d = 0, expect = true; j < code.length; j++) {
      const c = code[j];
      if (d === 0 && c === "]") break;
      if ("([{".includes(c)) { d++; expect = false; }
      else if (")]}".includes(c)) d--;
      else if (d === 0 && c === ",") expect = true;
      else if (d === 0 && expect && /[A-Za-z_@]/.test(c)) {
        let e = j; while (e < code.length && /[\w@]/.test(code[e])) e++;
        let k = e; while (/\s/.test(code[k] || "")) k++;
        if (code[k] === ":" && code[k + 1] !== ":") { j = k; continue; } // [assembly: X], [return: X]
        heads.add(j); expect = false; j = e - 1;
      }
    }
  }
  return heads;
}
// One walk over the code: the namespaces and types it declares, its using lines, its extension methods, and the code
// left to read for names (using lines, namespace lines and enum members blanked).
function csWalk(text) {
  const { code, strings } = csScan(csIfFirst(text));
  const types = [], spaces = new Set(), usings = [], exts = [], cuts = [], nsAt = [];
  let fileNs = "", pending = null;
  const stack = [];
  const nsNow = () => stack.findLast((x) => x.kind === "ns")?.name ?? fileNs;
  for (const m of code.matchAll(CS_DECL)) {
    if (m[1]) {
      const name = m[1].replace(/^global::/, ""), full = nsNow() ? `${nsNow()}.${name}` : name;
      spaces.add(full); cuts.push([m.index, m.index + m[0].length - 1]);
      if (m[2] === ";") fileNs = full; else stack.push({ kind: "ns", name: full });
      nsAt.push({ at: m.index, ns: full });
      continue;
    }
    const name = m[4] || m[6];
    if (name) {
      if (CS_NOT_TYPE.has(name) || name === "where") continue; // `where T : class` then `where U : …`
      const outer = stack.findLast((x) => x.kind !== "other"), inType = outer && outer.kind !== "ns";
      const prefix = inType ? outer.name : nsNow(), full = prefix ? `${prefix}.${name}` : name;
      const fileLocal = (inType && outer.fileLocal) || CS_FILE_LOCAL.test(code.slice(Math.max(m.index - 80, 0), m.index));
      types.push({ full, arity: csArity(m[5] || m[7]), ns: nsNow(), fileLocal });
      if (m[4]) pending = { kind: m[3] === "enum" ? "enum" : "type", name: full, fileLocal };
      continue;
    }
    if (m[0] === "{") { stack.push({ ...(pending || { kind: "other" }), from: m.index }); pending = null; }
    else if (m[0] === "}") { const top = stack.pop(); if (top?.kind === "enum") csEnumMembers(code, top.from, m.index, cuts); if (top?.kind === "ns") nsAt.push({ at: m.index, ns: nsNow() }); }
    else pending = null; // `record Money(decimal Amount);` has no body
  }
  if (!spaces.size) spaces.add("");
  const nsOf = (at) => nsAt.findLast((x) => x.at <= at)?.ns ?? "";
  for (const m of code.matchAll(CS_USING)) {
    usings.push({ global: !!m[1], static: !!m[2], alias: m[3] || null, target: m[4].replace(/^global::/, ""), arity: csArity(m[5]), ns: nsOf(m.index) });
    cuts.push([m.index, m.index + m[0].length]);
  }
  // Name<T>(this X x, …), read back from the (. Not a call that passes `this as X` or `this is X`.
  for (const m of code.matchAll(/\(\s*this\s+(?!(?:is|as|switch|with|and|or|not)\b)[@\w]/g)) {
    let i = m.index - 1, gen = "";
    while (/\s/.test(code[i] || "")) i--;
    if (code[i] === ">") { const lt = csBack(code, i); gen = code.slice(lt, i + 1); i = lt - 1; while (/\s/.test(code[i] || "")) i--; }
    let s0 = i; while (s0 >= 0 && /\w/.test(code[s0])) s0--; // read back, not code.slice(0, i).match(/\w+$/): that rescans the file per method
    const name = s0 < i ? code.slice(s0 + 1, i + 1) : undefined;
    if (!name || CS_NOT_TYPE.has(name)) continue;
    const params = csArgs(code, m.index).slice(1); // past the `this` one
    const max = params.some((x) => /^params\b/.test(x)) ? Infinity : params.length, min = params.filter((x) => !/^params\b/.test(x) && !/=/.test(x)).length;
    exts.push({ ns: nsOf(m.index), name, arity: csArity(gen), min, max });
  }
  const chars = code.split("");
  for (const [a, b] of cuts) for (let i = a; i < b; i++) if (chars[i] !== "\n") chars[i] = " ";
  return { code: chars.join(""), strings, types, spaces: [...spaces], usings, exts };
}
// file -> walk; full name -> [{ file, arity }]; every namespace; namespaces holding a type; ns -> method -> [ext]
const csInfo = new Map(), csTypes = new Map(), csSpaces = new Set(), csTypeSpaces = new Set(), csExt = new Map();
for (const f of files) if (langOf(f) === "cs") {
  const w = csWalk(src.get(f));
  csInfo.set(f, w);
  for (const t of w.types) if (!t.fileLocal) { (csTypes.get(t.full) || csTypes.set(t.full, []).get(t.full)).push({ file: f, arity: t.arity }); csTypeSpaces.add(t.ns); }
  for (const ns of w.spaces) for (let p = ns; p; p = p.slice(0, Math.max(p.lastIndexOf("."), 0))) csSpaces.add(p);
  for (const x of w.exts) { const by = csExt.get(x.ns) || csExt.set(x.ns, new Map()).get(x.ns); (by.get(x.name) || by.set(x.name, []).get(x.name)).push({ ...x, file: f }); }
}
// Projects: a file belongs to the nearest folder with a .csproj. Global usings come from that project's code, its
// .csproj and the nearest Directory.Build.props, as MSBuild reads them. Each project's name (and RootNamespace) is a
// root of the namespaces the repo owns.
const csprojs = repoFiles.filter((f) => f.endsWith(".csproj")), csprojDirs = new Set(csprojs.map((f) => path.posix.dirname(f)));
const csProps = new Set(repoFiles.filter((f) => path.posix.basename(f) === "Directory.Build.props").map((f) => path.posix.dirname(f)));
const csUp = (dir, has) => { for (let d = dir; ; d = path.posix.dirname(d)) { if (has.has(d)) return d; if (d === "." || d === "/" || d === "") return null; } };
const csProjectOf = (f) => csUp(path.posix.dirname(f), csprojDirs) ?? "";
const csXml = (rel) => { try { return fs.readFileSync(path.join(repo, rel), "utf8"); } catch { return ""; } };
const csRoots = new Set();
for (const p of csprojs) {
  csRoots.add(path.posix.basename(p, ".csproj"));
  for (const m of csXml(p).matchAll(/<(?:RootNamespace|AssemblyName)>\s*([\w.]+)\s*</g)) csRoots.add(m[1]);
}
const csUnderRoot = (ns) => [...csRoots].some((r) => ns === r || ns.startsWith(r + ".") || r.startsWith(ns + "."));
// Does the repo own this namespace? Beside projects: one of theirs. Without any: one that holds a type of the repo's.
const csOwns = (ns) => (csRoots.size ? csSpaces.has(ns) && csUnderRoot(ns) : csTypeSpaces.has(ns));
const csGlobals = new Map(); // project dir -> { usings, statics, aliases }
function csMsbuildUsings(rel, g) {
  for (const m of csXml(rel).matchAll(/<Using\b([^>]*)>/g)) {
    const attr = (k) => (m[1].match(new RegExp(`\\b${k}\\s*=\\s*["']([^"']*)["']`, "i")) || [])[1];
    const inc = attr("Include");
    if (!inc) continue;
    if (attr("Alias")) g.aliases.set(attr("Alias"), { target: inc.replace(/<.*$/, ""), arity: csArity(inc.match(/<.*>$/)?.[0]) });
    else if (/^true$/i.test(attr("Static") || "")) g.statics.add(inc); else g.usings.add(inc);
  }
}
function csGlobalsOf(proj) {
  if (csGlobals.has(proj)) return csGlobals.get(proj);
  const g = { usings: new Set(), statics: new Set(), aliases: new Map(), outside: [] };
  csGlobals.set(proj, g);
  for (const p of csprojs) if (path.posix.dirname(p) === (proj || ".")) csMsbuildUsings(p, g);
  const props = csUp(proj || ".", csProps);
  if (props !== null) csMsbuildUsings(path.posix.join(props, "Directory.Build.props"), g);
  // MSBuild's <Using> lines have no file of their own: someone else's namespace there is outside for every file.
  g.outside = [...g.usings, ...g.statics].filter((ns) => !csTypes.has(ns) && !(csSpaces.has(ns) && csOwns(ns)));
  for (const [f, w] of csInfo) if (csProjectOf(f) === proj) for (const u of w.usings) if (u.global) {
    if (u.alias) g.aliases.set(u.alias, { target: u.target, arity: u.arity }); else if (u.static) g.statics.add(u.target); else g.usings.add(u.target);
  }
  return g;
}
const csPrefixes = (ns) => { const out = []; for (let p = ns; ; p = p.slice(0, Math.max(p.lastIndexOf("."), 0))) { out.push(p); if (!p) return out; } };
const csJoin = (a, b) => (a ? `${a}.${b}` : b);
const csHas = (full, arity) => { const list = csTypes.get(full); return !!list && (arity == null || list.some((x) => x.arity === arity)); };
const CS_CHAIN = /(?<![\w.@$])(global::)?@?[A-Za-z_]\w*(?:\s*\.\s*@?[A-Za-z_]\w*)*/g;
// After a bare name: what only a value can be followed by (an end, an operator), not a type.
const CS_VALUE_NEXT = /^\s*(?:;|==|!=|&&|\|\||\?\?|<=|>=|[-+*/%^]|\s>\s|\s\?\s)/;
function csImports(f, text) {
  const w = src.get(f) === text && csInfo.has(f) ? csInfo.get(f) : csWalk(text);
  const proj = csProjectOf(f), g = csGlobalsOf(proj), local = new Set(), external = new Set();
  // A using inside a namespace is read from there first: `namespace Shop { using Billing; }` is Shop.Billing.
  const resolved = (u) => csPrefixes(u.ns).map((p) => csJoin(p, u.target)).find((t) => csTypes.has(t) || csSpaces.has(t)) ?? u.target;
  const mine = w.usings.map((u) => ({ ...u, full: resolved(u) }));
  const usings = [...new Set([...mine.filter((u) => !u.alias && !u.static).map((u) => u.full), ...g.usings])];
  // Where each using is in force, as C# looks names up: namespace by namespace from the inside out, a namespace's own
  // types first, then the aliases and usings written inside that namespace's block, so `namespace Shop.Api { using
  // Billing; }` finds Billing.Order before Shop.Order. File-level and global usings come last, after every namespace.
  const levelOf = (p) => {
    const own = mine.filter((u) => u.ns === p), top = p === "";
    return {
      p,
      aliases: new Map([...(top ? g.aliases : []), ...own.filter((u) => u.alias).map((u) => [u.alias, { target: u.full, arity: u.arity }])]),
      usings: [...new Set([...own.filter((u) => !u.alias && !u.static).map((u) => u.full), ...(top ? g.usings : [])])],
      statics: [...new Set([...own.filter((u) => u.static && !u.alias).map((u) => u.full), ...(top ? g.statics : [])])],
    };
  };
  const levels = [...new Set(w.spaces.flatMap(csPrefixes))].filter(Boolean).map(levelOf).concat(levelOf(""));
  // The files of a type with that arity: the ones in this project when there are any (two projects can each declare
  // App.Program). No type of that arity, no arrow: a local Result<T> isn't someone else's Result.
  const add = (full, arity) => {
    const list = (csTypes.get(full) || []).filter((x) => arity == null || x.arity === arity);
    const ours = list.filter((x) => csProjectOf(x.file) === proj);
    for (const x of ours.length ? ours : list) if (x.file !== f) local.add(x.file);
  };
  const lookup = (full, arity) => (csHas(full, arity) ? { type: full } : csSpaces.has(full) ? { ns: full } : null);
  const memo = new Map();
  // Where a bare name is looked for: the types this file declares (inner first), then its namespace and those above it.
  const nested = w.types.map((t) => t.full).sort((a, b) => b.length - a.length);
  const above = [...new Set([...nested, ...w.spaces.flatMap(csPrefixes)])];
  const first = (name, arity) => { // what a bare name means here: a type, a namespace, or nothing of ours
    const key = `${name}/${arity}`;
    if (memo.has(key)) return memo.get(key);
    let r = null;
    for (const t of nested) if (!r && csHas(csJoin(t, name), arity)) r = { type: csJoin(t, name) };
    for (const l of levels) {
      if (r) break;
      if (csHas(csJoin(l.p, name), arity)) { r = { type: csJoin(l.p, name) }; break; }
      if (l.aliases.has(name)) { const a = l.aliases.get(name); r = lookup(a.target, a.arity); if (r?.type) r = { ...r, arity: a.arity }; if (r) break; }
      for (const u of l.usings) if (!r && csHas(`${u}.${name}`, arity)) r = { type: `${u}.${name}` };
      for (const s of l.statics) if (!r && csHas(`${s}.${name}`, arity)) r = { type: `${s}.${name}` };
    }
    for (const p of above) if (!r && csSpaces.has(csJoin(p, name))) r = { ns: csJoin(p, name) };
    memo.set(key, r);
    return r;
  };
  // The using lines themselves: a namespace the repo doesn't own is outside; a static or aliased type of ours is used.
  for (const u of mine) {
    const hit = lookup(u.full, null);
    if (!hit || (hit.ns && !csOwns(hit.ns))) external.add(u.target);
    if (hit?.type && (u.static || u.alias) && !u.global) add(hit.type, u.alias ? u.arity : null);
  }
  for (const ns of g.outside) external.add(ns);
  const code = w.code, heads = csAttrHeads(code);
  for (const m of code.matchAll(CS_CHAIN)) {
    const parts = m[0].replace(/^global::/, "").replace(/[\s@]/g, "").split(".");
    const attr = heads.has(m.index), end = m.index + m[0].length, after = code.slice(end, end + 200);
    const gen = attr ? null : after.match(new RegExp(`^\\s*(${CS_GEN})`)), arity = gen ? csArity(gen[1]) : 0;
    let cur = null, hit = null;
    for (let k = 0; k < parts.length; k++) {
      // a name before a dot has no type arguments (a < would have ended the chain); the last has those written after it
      const last = k === parts.length - 1, a = last ? (attr ? null : arity) : 0, names = attr && last ? [parts[k] + "Attribute", parts[k]] : [parts[k]];
      let next = null;
      for (const name of names) if (!next) next = k === 0 ? (m[1] ? lookup(name, a) : first(name, a)) : lookup(`${cur.type || cur.ns}.${name}`, a);
      if (!next || (cur?.type && !next.type)) break; // past a type, only its nested types
      cur = next;
      if (cur.type) hit = { full: cur.type, k, arity: cur.arity ?? a };
    }
    const tail = gen ? after.slice(gen[0].length) : after;
    if (!hit) { // someone else's type, written out in full: new Stripe.ChargeService(), global::X.Y z
      const lead = code.slice(Math.max(m.index - 40, 0), m.index), made = /\bnew\s*$/.test(lead);
      if (parts.length > 1 && /^[A-Z]/.test(parts[0]) && !first(parts[0], null) && (made || !/^\s*\(/.test(tail))
        && (m[1] || made || /\b(?:is|as)\s*$|\btypeof\s*\(\s*$|[<:]\s*$/.test(lead) || /^\s+@?[A-Za-z_]\w*\s*(?:[;=,){]|=>)/.test(tail))) external.add(parts.join("."));
      continue;
    }
    let b = m.index - 1;
    while (b >= 0 && /\s/.test(code[b])) b--;
    let w0 = b; while (w0 >= 0 && /\w/.test(code[w0])) w0--;
    const before = code.slice(Math.max(m.index - 120, 0), m.index), prevWord = w0 < b ? code.slice(w0 + 1, b + 1) : undefined;
    if (prevWord && CS_TYPE_WORDS.has(prevWord)) continue; // the name being declared
    if (hit.k === parts.length - 1 && !attr) {
      if (/^\s*\(/.test(tail) && !/\b(?:new|operator)\s*$/.test(before)) continue; // a call, or a method's name
      if (/^\s*:(?!:)/.test(tail) && /[[({,]\s*$/.test(before)) continue; // a named argument, a property pattern { Order: 1 }
      if (/^\s*=(?![=>])/.test(tail)) continue; // Order = 1: assigned to, so a member or a variable
      if (CS_VALUE_NEXT.test(tail) && !/\b(?:is|as)\s*$/.test(before) && !/:\s*$/.test(before)) continue; // return Order; Order > 0
      if (/^\s*(?:=>|[{;,)])/.test(tail) && (/(?:(?<!=)>|[?\]])\s*$/.test(before) || (prevWord && !CS_NOT_TYPE.has(prevWord) && /\w\s+$/.test(before)))) continue; // int Order;
    }
    add(hit.full, hit.arity);
  }
  // Extension methods: `.AddShop(` where a namespace in view declares one taking that many arguments (and type
  // arguments, when the call spells them out): `locks.Remove(key)` isn't `Remove<TC>(this Entity e)`.
  const seen = [...new Set([...w.spaces.flatMap(csPrefixes), ...usings])].map((ns) => csExt.get(ns)).filter(Boolean);
  if (seen.length) for (const m of code.matchAll(new RegExp(String.raw`\.\s*(\w+)\s*(${CS_GEN})?\s*\(`, "g"))) {
    let n = -1;
    for (const by of seen) for (const x of by.get(m[1]) || []) {
      if (n < 0) n = csArgs(code, m.index + m[0].length - 1).length;
      if (x.file !== f && n >= x.min && n <= x.max && (!m[2] || csArity(m[2]) === x.arity)) local.add(x.file);
    }
  }
  return { local: [...local], external: [...external] };
}
// Swift: modules are SwiftPM targets, read from each Package.swift as text (it is code, so it is never run), and
// outside every target, the folder a file sits in: the first folder below the one that holds the .xcodeproj (below the
// repo root when there is none). Files a package's targets don't take (a script, an example) are no module: they see
// only their own folder, unless an .xcodeproj is as near to them as the Package.swift. A file sees every name its own
// module declares at the top level without an import, and through `import` (`@testable import X`, `import struct X.Y`,
// and what those modules `@_exported import`) the names of other modules. So it links to the files that declare the
// types it names and the top-level functions it calls: in its own module first, then in the modules it imports, and by
// qualified name (`Core.Plan`; a type named like its module hides the module, as in Swift, where the file can see that
// type). `extension Plan` links to the file that declares Plan. A type declared in an extension (`extension Editor {
// struct Toolbar {} }`) is found as `Editor.Toolbar`, and as `Toolbar` inside Editor and its extensions, before any
// other Toolbar. A private or fileprivate top-level declaration is its own file's only, and a name the file declares
// itself (a nested type, a member, a generic parameter) stays in the file. An import of a module the repo doesn't have
// is outside, named as written (`FoundationModels`, `Alamofire`).
// Only code names things: comments (nested /* */ too), strings (regular, multi-line and raw; interpolations keep their
// code), extended regex literals (`#/…/#` where a value starts), import lines and #if conditions are taken out first. A
// member (`x.Plan`), a declared name and an argument label are not references, and a lowercase name is one only as a
// call (`f(…)`, `f { … }`).
// Not read: Xcode targets whose module isn't their folder (one target over several folders, or several in one),
// manifests that compute their targets, a target's `sources:` and `exclude:`, members added in extensions, names made
// by macros, regex literals between bare slashes (`/\d+/`), calls into the repo's C targets, module names with letters
// outside ASCII, and types only inferred (`let x = make()` doesn't name the type make() returns). A repo type named
// like an SDK type (List, App) also gets arrows from uses of the SDK type.
// Interpolations nest. Deeper than this (no real file is), strings inside a hole are not followed and its code names
// nothing, so a crafted file still reads in linear time.
const SW_DEEPEST = 64;
function swString(text, i, depth = 0) { // from the #s or " that open a string to just past its close; holes are interpolations
  let p = i;
  while (text[p] === "#") p++;
  if (text[p] !== '"') return null;
  const hashes = "#".repeat(p - i);
  // """ opens a multi-line string only at the end of its line: #"""# is a one-line raw string that holds a quote
  const multi = text.startsWith('"""', p) && (!hashes || /^[ \t]*(\r?\n|$)/.test(text.slice(p + 3, p + 200)));
  const close = (multi ? '"""' : '"') + hashes, esc = "\\" + hashes, holes = [];
  let j = p + (multi ? 3 : 1), lines = 0;
  while (j < text.length) {
    if (text.startsWith(close, j)) return { end: j + close.length, holes, lines };
    if (text.startsWith(esc, j)) {
      const k = j + esc.length;
      if (text[k] === "(") {
        const e = swParenEnd(text, k, multi, depth + 1);
        holes.push({ from: k + 1, to: e });
        if (text[e] !== ")") { j = e; break; } // a one-line string's hole ends with its line, as in Swift's lexer
        j = e + 1;
        continue;
      }
      j = k + 1; // an escaped character: \" \\ \n
      continue;
    }
    if (text[j] === "\n") { if (!multi) break; lines++; }
    j++;
  }
  return { end: Math.min(j, text.length), holes, lines };
}
function swParenEnd(text, i, multi, depth) { // the ) that closes the ( at i, past strings inside (in a one-line string, or its line's end)
  for (let d = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n" && !multi) return i;
    if (c === "#" && depth <= SW_DEEPEST) { let p = i; while (text[p] === "#") p++; if (text[p] !== '"') { i = p - 1; continue; } i = Math.max(i, p - 11); } // a raw string, as swScan reads one
    if ((c === '"' || c === "#") && depth <= SW_DEEPEST) { const s = swString(text, i, depth); if (s) { i = s.end - 1; continue; } }
    if (c === "(") d++; else if (c === ")" && --d === 0) return i;
  }
  return text.length;
}
function swScan(text, depth = 0) { // the code with comments and strings taken out: a string leaves "" and the code of its holes
  let code = "";
  const n = text.length, next = new Map(); // a string -> where it next occurs: searched left to right, each part of the text once
  const nextAt = (s, from) => { const k = next.get(s); if (k !== undefined && (k < 0 || k >= from)) return k; const at = text.indexOf(s, from); next.set(s, at); return at; };
  for (let i = 0; i < n; ) {
    const c = text[i];
    if (c === "/" && text[i + 1] === "/") { const e = text.indexOf("\n", i); i = e < 0 ? n : e; code += " "; continue; }
    if (c === "/" && text[i + 1] === "*") { // block comments nest in Swift
      let d = 0, j = i;
      while (j < n) {
        if (text.startsWith("/*", j)) { d++; j += 2; } else if (text.startsWith("*/", j)) { j += 2; if (--d === 0) break; } else j++;
      }
      code += text.slice(i, j).replace(/[^\n]/g, "") + " ";
      i = j;
      continue;
    }
    // an extended regex literal, #/…/#, where a value starts: its braces and quotes are pattern. It ends on its line, unless
    // #/ ends the line.
    if (c === "#" && /^#+\//.test(text.slice(i, i + 12)) && /[\s(\[{,:=!&|?;<>]/.test(text[i - 1] ?? " ")) {
      const h = text.slice(i, i + 12).match(/^#+/)[0], from = i + h.length + 1, e = nextAt("/" + h, from), eol = nextAt("\n", from);
      if (e > 0 && (eol < 0 || e < eol || /^[ \t]*\r?$/.test(text.slice(from, eol)))) { code += '""' + text.slice(i, e).replace(/[^\n]/g, ""); i = e + h.length + 1; continue; }
    }
    if (c === '"' || (c === "#" && /^#+"/.test(text.slice(i, i + 12)))) {
      const s = swString(text, i, depth);
      if (s) {
        code += '""';
        for (const h of s.holes) code += depth < SW_DEEPEST ? ` (${swScan(text.slice(h.from, h.to), depth + 1)}) ` : " ";
        code += "\n".repeat(s.lines);
        i = s.end;
        continue;
      }
    }
    if (c === "\x60") { // `default` is a name; a raw identifier with other characters (`Plan starts empty`) names nothing
      const e = text.slice(i + 1, i + 256).search(/[\x60\n]/);
      if (e > 0 && text[i + 1 + e] === "\x60") { const name = text.slice(i, i + e + 2); code += /^\x60[A-Za-z_]\w*\x60$/.test(name) ? name : " "; i += e + 2; continue; }
    }
    code += c; i++;
  }
  return code;
}
// Targets, from each Package.swift (and Package@swift-6.0.swift): `.target(name: "Core", path: "Sources/Core")`, or the
// target's own folder in the first of SwiftPM's predefined folders the package has: Sources, Source, src, srcs (tests look
// in Tests first, plugins in Plugins). Since tools 5.9 a package's only target of its kind may be the whole folder. A
// `.target(name:)` in a dependency list is the same target again, so names are kept once (a real `path:` wins). The
// module is the target's name with other characters as _ (a first digit too: 3D is _D), kept apart from a module of the
// same name in another package or project (ios/Runner and macos/Runner): an import finds the one in its own package or
// project first, then any (a local package elsewhere in the repo).
const SW_SOURCES = ["Sources", "Source", "src", "srcs"];
const SW_TARGET_DIRS = { target: SW_SOURCES, executableTarget: SW_SOURCES, macro: SW_SOURCES, testTarget: ["Tests", ...SW_SOURCES], plugin: ["Plugins"] };
const swTargets = [], swPackageDirs = [], swModuleName = (name) => name.replace(/\W/g, "_").replace(/^\d/, "_");
const swSorted = [...repoFiles].sort(), swFolders = new Map(); // a package's folders, each with what is below it
const swFilesUnder = (root) => { // the files below a folder: a run of the sorted list
  if (!root) return swSorted;
  let lo = 0, hi = swSorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (swSorted[mid] < root + "/") lo = mid + 1; else hi = mid; }
  let end = lo;
  while (end < swSorted.length && swSorted[end].startsWith(root + "/")) end++;
  return swSorted.slice(lo, end);
};
for (const pf of repoFiles.filter((f) => /^Package(@swift-[\d.]+)?\.swift$/.test(path.posix.basename(f)))) {
  const root = path.posix.dirname(pf) === "." ? "" : path.posix.dirname(pf);
  swPackageDirs.push(root);
  const folders = new Set();
  for (const f of swFilesUnder(root)) { const rel = root ? f.slice(root.length + 1) : f; for (let i = rel.indexOf("/"); i > -1; i = rel.indexOf("/", i + 1)) folders.add(rel.slice(0, i)); }
  const has = (dir) => folders.has(dir);
  let raw;
  try { raw = fs.readFileSync(path.join(repo, pf), "utf8"); } catch { continue; }
  const text = raw.replace(/("(?:\\.|[^"\\\n])*")|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m, s) => s ?? ""); // comments out, strings kept
  const masked = text.replace(/"(?:\\.|[^"\\\n])*"/g, (s) => '"' + "_".repeat(s.length - 2) + '"'); // a ")" in a string closes nothing
  const found = new Map();
  for (const m of masked.matchAll(/\.(target|executableTarget|testTarget|macro|plugin)\s*\(/g)) {
    const open = m.index + m[0].length - 1, args = topLevel(text.substr(open + 1, block(masked, open).length));
    const arg = (k) => (args.map((a) => a.match(new RegExp(`^${k}\\s*:\\s*"([^"]*)"`))).find(Boolean) || [])[1];
    const name = arg("name");
    if (!name || (found.has(name) && !arg("path"))) continue;
    const dirs = SW_TARGET_DIRS[m[1]];
    found.set(name, { name, path: arg("path"), base: dirs.find(has) ?? dirs[0], kind: m[1] === "testTarget" || m[1] === "plugin" ? m[1] : "" });
  }
  const tools = raw.match(/^\s*\/\/\s*swift-tools-version\s*:\s*(\d+)\.(\d+)/), whole = !!tools && (+tools[1] > 5 || (+tools[1] === 5 && +tools[2] >= 9));
  const kinds = new Map();
  for (const t of found.values()) kinds.set(t.kind, (kinds.get(t.kind) || 0) + 1);
  for (const t of found.values()) {
    const own = t.path ?? `${t.base}/${t.name}`;
    const alone = whole && !t.path && !has(own) && kinds.get(t.kind) === 1;
    const dir = path.posix.normalize(path.posix.join(root || ".", alone ? t.base : own)).replace(/\/$/, "");
    swTargets.push({ root, name: swModuleName(t.name), dir: dir === "." ? "" : dir });
  }
}
const swXcodeDirs = [...new Set(repoFiles.filter((f) => f.includes(".xcodeproj/")).map((f) => path.posix.dirname(f.slice(0, f.indexOf(".xcodeproj/")))))]
  .map((d) => (d === "." ? "" : d)).sort((a, b) => b.length - a.length);
swPackageDirs.sort((a, b) => b.length - a.length);
// A module is its package's or project's folder and its name: "Packages/Models\0Models"
const swKey = (root, name) => `${root}\0${name}`, swNameOf = (key) => key.slice(key.indexOf("\0") + 1), swRootOf = (key) => key.slice(0, key.indexOf("\0"));
const swTargetAt = new Map(), swProjects = new Set(swXcodeDirs), swPackages = new Set(swPackageDirs);
for (const t of swTargets) if (!swTargetAt.has(t.dir)) swTargetAt.set(t.dir, t);
const swDeepest = (f, at) => { // the deepest of these folders that holds f
  for (let d = path.posix.dirname(f); ; d = path.posix.dirname(d)) { const k = d === "." ? "" : d; if (at.has(k)) return at instanceof Map ? at.get(k) : k; if (!k) return undefined; }
};
function swModuleOf(f) {
  const best = swDeepest(f, swTargetAt);
  if (best) return swKey(best.root, best.name);
  const project = swDeepest(f, swProjects), pkg = swDeepest(f, swPackages);
  const own = pkg !== undefined && (project === undefined || pkg.length > project.length); // in a package, in none of its targets
  const base = own ? pkg : project ?? "", rest = base ? f.slice(base.length + 1) : f, dir = rest.includes("/") ? rest.slice(0, rest.indexOf("/")) : "";
  if (own) return swKey(dir ? (base ? base + "/" : "") + dir : base, ""); // its folder's files see each other, and no import finds them
  return swKey(base, swModuleName(dir));
}
const SW_MODS = String.raw`(?:(?:public|internal|fileprivate|private|open|package|final|indirect|nonisolated|distributed|static|class|override|mutating|nonmutating|convenience|required|lazy|dynamic|weak|unowned|optional|prefix|postfix|infix|consuming|borrowing)(?:[ \t]*\([^)\n]{0,24}\))?\s+){0,10}`;
const SW_DECL = new RegExp(String.raw`(?<![\w.$])(${SW_MODS})(class|struct|enum|protocol|actor|typealias|extension|func|var|let|macro)[ \t]+\x60?([A-Za-z_]\w*)`, "g");
// An import line, to the end of the line: `@testable import Core`, `public import struct Foundation.Date`
const SW_IMPORT = /^[ \t]*(?:@\w+(?:\([^)\n]*\))?[ \t]+)*(?:(?:public|package|internal|fileprivate|private)[ \t]+)?import[ \t]+(?:(?:typealias|struct|class|enum|protocol|let|var|func)[ \t]+)?(\w+)[^\n]*/gm;
// What a file declares (top level: what others can see; anywhere: what stays in the file), what it extends (Editor, or
// Editor.Toolbar), the types it declares inside a top-level extension (Editor.Toolbar), and what it imports. Import lines
// and #if conditions (`canImport(UIKit)`, `os(Linux)`) name modules and platforms, not types: they are blanked.
function swWalk(text) {
  let code;
  try { code = swScan(text.replace(/^\uFEFF/, "")); } catch { code = ""; } // a file the reader can't take loses only its own arrows, not the map
  const imports = [], exported = [];
  code = code.replace(SW_IMPORT, (m, x) => { imports.push(x); if (/@_exported\b/.test(m)) exported.push(x); return " ".repeat(m.length); })
    .replace(/^[ \t]*#(?:if|elseif)\b[^\n]*/gm, (m) => " ".repeat(m.length));
  const top = [], own = new Set(), ext = [], at = new Set(), nested = [], types = [];
  let d = 0, k = 0, next = null, inExt = null; // next: the extension whose { comes next; inExt: the one whose body this is
  for (const m of code.matchAll(SW_DECL)) {
    for (; k < m.index; k++) {
      if (code[k] === "{") { if (d++ === 0) { inExt = next; next = null; } }
      else if (code[k] === "}" && d > 0 && --d === 0) inExt = null;
    }
    const name = m[3], nameAt = m.index + m[0].length - name.length;
    if (m[2] === "extension") {
      if (d === 0) { next = name + code.slice(nameAt + name.length, nameAt + name.length + 200).match(/^(?:\s*\.\s*\x60?[A-Za-z_]\w*\x60?)*/)[0].replace(/[\s\x60]/g, ""); ext.push(next); }
      continue;
    }
    if (d === 0) next = null;
    own.add(name); at.add(nameAt);
    const open = !/\b(?:private|fileprivate)\b/.test(m[1]);
    if (d === 0 && open) top.push(name);
    if (d === 0 && /^(?:class|struct|enum|protocol|actor)$/.test(m[2])) types.push(name);
    else if (d === 1 && inExt && open && /^(?:class|struct|enum|protocol|actor|typealias)$/.test(m[2])) nested.push(`${inExt}.${name}`);
  }
  // names bound here: generic parameters (struct Box<Value>, func map<T: P>, init<T>) and associated types
  for (const m of code.matchAll(/(?:\b(?:init|subscript)|\b(?:class|struct|enum|actor|protocol|typealias|func)[ \t]+\x60?[A-Za-z_]\w*\x60?)[ \t]*<([^<>]*(?:<[^<>]*>[^<>]*)*)>/g))
    for (const g of m[1].split(",")) { const x = g.trim().match(/^(?:each[ \t]+)?([A-Za-z_]\w*)/); if (x) own.add(x[1]); }
  for (const m of code.matchAll(/\bassociatedtype[ \t]+([A-Za-z_]\w*)/g)) own.add(m[1]);
  return { code, top, own, ext, at, nested, types, imports, exported };
}
// A .docc catalog's code (tutorial listings) and a playground aren't built into a module: they declare and link nothing.
const SW_NOT_SOURCE = /(?:^|\/)[^/]+\.(?:docc|playground)\//;
// file -> walk (and its module); module -> top-level name -> [file]; module -> Outer.Inner -> [file], for the types
// declared in extensions; module -> the modules it re-exports with @_exported import
const swInfo = new Map(), swNames = new Map(), swNested = new Map(), swExports = new Map();
for (const f of files) if (langOf(f) === "swift" && !SW_NOT_SOURCE.test(f)) {
  const w = { ...swWalk(src.get(f)), mod: swModuleOf(f) };
  swInfo.set(f, w);
  const by = swNames.get(w.mod) || swNames.set(w.mod, new Map()).get(w.mod);
  for (const name of w.top) (by.get(name) || by.set(name, []).get(name)).push(f);
  for (const x of w.exported) (swExports.get(w.mod) || swExports.set(w.mod, new Set()).get(w.mod)).add(x);
}
const swDeclaredIn = new Map(); // top-level name -> the modules that declare it
for (const [mod, by] of swNames) for (const name of by.keys()) (swDeclaredIn.get(name) || swDeclaredIn.set(name, []).get(name)).push(mod);
const swKeys = new Map(); // module name -> its modules, one per package or project that has it
for (const k of new Set([...swTargets.map((t) => swKey(t.root, t.name)), ...swNames.keys()])) if (swNameOf(k)) (swKeys.get(swNameOf(k)) || swKeys.set(swNameOf(k), []).get(swNameOf(k))).push(k);
const swModules = new Set(swKeys.keys());
const swModule = (name, root) => { const all = swKeys.get(name) || [], mine = all.filter((k) => swRootOf(k) === root); return mine.length ? mine : all; };
// A type named so that the file sees, in its module or one it imports: then Core.Editor is that type's Editor, not module Core's
const swSeesType = (w, name) => [w.mod, ...w.imports.flatMap((x) => swModule(x, swRootOf(w.mod)))].some((k) => swNames.get(k)?.has(name));
for (const [f, w] of swInfo) for (const p of w.nested) { // `extension Core.Editor` declares Editor's types, as `extension Editor` does
  const [head, ...rest] = p.split("."), key = rest.length > 1 && swModules.has(head) && !swSeesType(w, head) ? rest.join(".") : p;
  const by = swNested.get(w.mod) || swNested.set(w.mod, new Map()).get(w.mod);
  (by.get(key) || by.set(key, []).get(key)).push(f);
}
const swNestedKeys = [...swNested.values()].flatMap((by) => [...by.keys()]);
const swOuter = new Set(swNestedKeys.map((p) => p.slice(0, p.indexOf("."))));
const swChildren = new Map(); // module -> Editor -> Toolbar -> [file]: the same types, by the type they are declared in
for (const [mod, by] of swNested) for (const [p, list] of by) {
  const i = p.lastIndexOf("."), parents = swChildren.get(mod) || swChildren.set(mod, new Map()).get(mod);
  (parents.get(p.slice(0, i)) || parents.set(p.slice(0, i), new Map()).get(p.slice(0, i))).set(p.slice(i + 1), list);
}
// Contextual keywords that open a block, and the conditions before one (`if ready {`, `for x in xs {`): not trailing-closure calls
const SW_BLOCK_WORD = /^(?:get|set|willSet|didSet|init|deinit|do|else|repeat|defer|catch|switch|if|guard|while|for|in|return|throws|rethrows|async|some|any|where)$/;
const SW_CONDITION = /\b(?:if|while|guard|switch|where|case|catch)\b[^{};\n]*$|\bfor\b[^{};\n]*\bin\b[^{};\n]*$/;
function swImports(f, text) {
  if (SW_NOT_SOURCE.test(f)) return { local: [], external: [] };
  // from the text given, not the index: history scans old versions of files, some no longer in the tree
  const w = src.get(f) === text && swInfo.has(f) ? swInfo.get(f) : { ...swWalk(text), mod: swModuleOf(f) };
  const local = new Set(), external = new Set(), seen = new Set(), root = swRootOf(w.mod);
  const see = (first) => { // a module and what it re-exports, in that order (a stack: a chain may be thousands long)
    for (const stack = [first]; stack.length; ) {
      const k = stack.pop();
      if (k === w.mod || seen.has(k)) continue;
      seen.add(k);
      const next = [...(swExports.get(k) || [])].flatMap((y) => swModule(y, swRootOf(k)));
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
    }
  };
  for (const x of w.imports) { const mods = swModule(x, root); if (mods.length) mods.forEach(see); else external.add(x); }
  for (const x of swExports.get(w.mod) || []) swModule(x, root).forEach(see); // the module's own @_exported imports reach all its files
  const find = (mod, name) => swNames.get(mod)?.get(name) || [];
  const inner = (p) => [w.mod, ...seen].flatMap((x) => swNested.get(x)?.get(p) || []);
  const add = (list) => { for (const g of list) if (g !== f) local.add(g); };
  const resolve = (name) => { const mine = find(w.mod, name); return mine.length ? mine : (swDeclaredIn.get(name) || []).filter((x) => seen.has(x)).flatMap((x) => find(x, name)); };
  const moduleOnly = (name) => swModules.has(name) && !resolve(name).length;
  const chained = new Set();
  const chain = (head, tail) => { // Editor.Toolbar.Item: Editor.Toolbar, then Editor.Toolbar.Item, while the names are types
    for (const seg of tail) { if (!/^_*[A-Z]/.test(seg) || chained.has((head += "." + seg))) break; chained.add(head); add(inner(head)); }
  };
  // the types this file extends or declares: inside them, Toolbar can be a type an extension of Editor declares
  const exts = [...w.ext.map((p) => { const [head, ...tail] = p.split("."); return tail.length && moduleOnly(head) ? tail.join(".") : p; }), ...w.types];
  // Toolbar, from inside Editor or another extension of it (or of Editor.Item): Editor's Toolbar before any other
  const scoped = new Map(), scopes = new Set(); // Toolbar -> [file], from the first of these types that has one
  for (const p of exts) for (let q = p; q && !scopes.has(q); q = q.slice(0, Math.max(0, q.lastIndexOf(".")))) {
    scopes.add(q);
    const here = new Map();
    for (const x of [w.mod, ...seen]) for (const [n, list] of swChildren.get(x)?.get(q) || []) here.set(n, [...(here.get(n) || []), ...list]);
    for (const [n, list] of here) if (!scoped.has(n)) scoped.set(n, list);
  }
  for (const p of w.ext) {
    let [head, ...tail] = p.split(".");
    if (tail.length && moduleOnly(head)) { add(swModule(head, root).flatMap((k) => find(k, tail[0]))); [head, ...tail] = tail; } // extension Core.Plan
    else if (!w.own.has(head)) add(resolve(head));
    chain(head, tail);
  }
  const code = w.code, done = new Set();
  for (const m of code.matchAll(/(?<![\w$])\x60?([A-Za-z_]\w*)\x60?/g)) {
    const name = m[1], i = m.index + (code[m.index] === "\x60" ? 1 : 0), end = m.index + m[0].length;
    if (w.at.has(i)) continue;
    const type = /^_*[A-Z]/.test(name);
    if (!swModules.has(name) && !resolve(name).length && !(type && (swOuter.has(name) || scoped.has(name)))) continue; // nothing of ours
    let b = m.index - 1;
    while (b >= 0 && /\s/.test(code[b])) b--;
    if (code[b] === "." && code.slice(b - 2, b) !== "..") continue; // a member, or the tail of a qualified name (read at its head); not 0...Max
    const after = code.slice(end, end + 160);
    const tail = type || swModules.has(name) ? (after.match(/^(?:\s*\.\s*\x60?[A-Za-z_]\w*\x60?)+/)?.[0] || "").split(".").slice(1).map((s) => s.replace(/[\s\x60]/g, "")) : [];
    if (moduleOnly(name)) { // Core.Plan: a module, then one of its names (Core.Editor.Toolbar: a type in an extension of it)
      const mods = swModule(name, root);
      if (tail.length) add(mods.flatMap((k) => find(k, tail[0])));
      for (let n = 1, p = tail[0]; n < tail.length; n++) { p += "." + tail[n]; add(mods.flatMap((k) => swNested.get(k)?.get(p) || [])); }
      continue;
    }
    if (type) chain(name, tail); // Editor.Toolbar: a type declared in an extension of Editor
    if (w.own.has(name) || done.has(name)) continue; // declared here: its own types, a nested type, a member, a local
    // lowercase: only a call can be a top-level function: f(…), or f { … } where that isn't a block (`get {`, `if ready {`)
    if (!type && !/^\s*\(/.test(after) && !(/^[ \t]*\{/.test(after) && !SW_BLOCK_WORD.test(name) && !SW_CONDITION.test(code.slice(Math.max(0, m.index - 120), m.index)))) continue;
    if (/^\s*:(?!:)/.test(after) && /[(,]\s*$/.test(code.slice(Math.max(m.index - 80, 0), m.index))) continue; // an argument label
    const hit = (type && scoped.get(name)) || resolve(name);
    if (hit.length) { add(hit); done.add(name); }
  }
  return { local: [...local], external: [...external] };
}
const importsOf = { js: jsImports, jvm: jvmImports, py: pyImports, cpp: cppImports, go: goImports, rs: rsImports, php: phpImports, ex: exImports, cs: csImports, swift: swImports };
const scanImports = (f, text) => importsOf[langOf(f)]?.(f, text) ?? { local: [], external: [] };

// 3b. Tables: read from Drizzle (pgTable/mysqlTable/sqliteTable), JPA @Entity classes, SQL CREATE TABLE and Prisma models.
// Each table: { name, columns: [{ n, t, k: "pk"|"fk"|"" }], refs: [table], file, sym (the code name that points at it) }.
const snake = (x) => x.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
function topLevel(body) { // split "a: x(), b: y({..})" at depth-0 commas, ignoring strings and comments
  const parts = []; let d = 0, cur = "", q = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i], n2 = body.slice(i, i + 2);
    if (q) { cur += c; if (c === "\\") { cur += body[++i] || ""; } else if (c === q) q = null; continue; }
    if (n2 === "//") { const e = body.indexOf("\n", i); i = e < 0 ? body.length : e; continue; }
    if (n2 === "/*") { const e = body.indexOf("*/", i + 2); i = e < 0 ? body.length : e + 1; continue; }
    if (c === '"' || c === "'" || c === "`") q = c;
    if ("({[".includes(c)) d++; if (")}]".includes(c)) d--;
    if (c === "," && d === 0) { parts.push(cur); cur = ""; } else cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map((x) => x.trim()).filter(Boolean);
}
function block(text, open) { // the text between the bracket at `open` and its match
  let d = 0;
  for (let i = open; i < text.length; i++) { if ("({[".includes(text[i])) d++; if (")}]".includes(text[i]) && --d === 0) return text.slice(open + 1, i); }
  return "";
}
const tables = new Map();
// Ecto tables keep every schema file that maps them (App.User and App.Admin.UserView can both be `schema "users"`).
const addTable = (t) => {
  if (t.ecto) t.exFiles = new Set([t.file]);
  if (!tables.has(t.name)) return tables.set(t.name, t);
  const o = tables.get(t.name);
  for (const c of t.columns) if (!o.columns.some((x) => x.n === c.n)) o.columns.push(c);
  o.refs.push(...t.refs);
  if (t.ecto) { o.ecto = true; (o.exFiles ||= new Set()).add(t.file); if (t.sym) (o.alsoSyms ||= []).push(t.sym); }
};
for (const f of files) {
  const text = src.get(f);
  if (langOf(f) === "js") for (const m of text.matchAll(/export\s+const\s+(\w+)\s*=\s*(?:pg|mysql|sqlite)Table\(\s*["'`](\w+)["'`]\s*,\s*\{/g)) {
    const cols = [], refs = [];
    for (const part of topLevel(block(text, m.index + m[0].length - 1))) {
      const c = part.match(/^(\w+)\s*:\s*(\w+)\s*\(\s*(?:["'`](\w+)["'`])?/); if (!c) continue;
      const r = part.match(/references\(\s*\(\)\s*(?::\s*\w+\s*)?=>\s*(\w+)\./);
      if (r) refs.push(r[1]);
      cols.push({ n: c[3] || snake(c[1]), t: c[2].replace(/Enum$/, " enum"), k: /primaryKey\(/.test(part) ? "pk" : r ? "fk" : "" });
    }
    addTable({ name: m[2], columns: cols, refs, file: f, sym: m[1], symRefs: true });
  }
  if (langOf(f) === "jvm" && /@Entity\b/.test(text)) {
    const cls = (text.match(/@Entity[\s\S]*?\bclass\s+(\w+)/) || [])[1]; if (!cls) continue;
    const name = (text.match(/@Table\s*\(\s*name\s*=\s*"(\w+)"/) || [])[1] || snake(cls);
    const cols = [], refs = []; let ann = [];
    const bodyStart = text.indexOf("{", text.indexOf("class " + cls));
    let depth = 0;
    for (const line of text.slice(bodyStart + 1).split("\n")) {
      const t = line.trim();
      if (depth === 0 && t.startsWith("@")) { ann.push(t); }
      else if (depth === 0) {
        const fm = t.match(/^(?:private|protected|public)\s+(?!static|final)([\w<>,.? ]+?)\s+(\w+)\s*(?:=[^;]*)?;/);
        if (fm && !ann.some((a) => /@Transient|@OneToMany|@ManyToMany/.test(a))) {
          const rel = ann.some((a) => /@(ManyToOne|OneToOne)/.test(a));
          const cn = (ann.join(" ").match(/@(?:Join)?Column\s*\([^)]*name\s*=\s*"(\w+)"/) || [])[1] || (rel ? snake(fm[2]) + "_id" : snake(fm[2]));
          if (rel) refs.push(fm[1]);
          cols.push({ n: cn, t: rel ? "→ " + fm[1] : fm[1], k: ann.some((a) => /@Id\b/.test(a)) ? "pk" : rel ? "fk" : "" });
        }
        if (t && !t.startsWith("@") && !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*")) ann = [];
      }
      for (const c of line.replace(/"[^"]*"/g, "")) { if (c === "{") depth++; if (c === "}") depth--; }
      if (depth < 0) break;
    }
    addTable({ name, columns: cols, refs, file: f, sym: cls, entity: true });
  }
  if (langOf(f) === "ex" && !f.endsWith(".heex") && /^\s*schema\s*\(?\s*"/m.test(text)) ectoSchemas(f, text);
}
// timestamps(inserted_at: :created_at, updated_at: false, type: :utc_datetime) -> its columns
function exStamps(t) {
  const type = (t.match(/\btype:\s*:(\w+)/) || [, "naive_datetime"])[1], out = [];
  for (const k of ["inserted_at", "updated_at"]) {
    const v = (t.match(new RegExp(`\\b${k}:\\s*(false|:\\w+|"\\w+")`)) || [])[1];
    if (v !== "false") out.push({ n: v ? v.replace(/[":]/g, "") : k, t: type, k: "" });
  }
  return out;
}
// Ecto: `schema "t" do` blocks (fields, belongs_to, timestamps, embeds) in the module that holds them. Blocks end
// at the `end` with the same indent, as `mix format` writes them.
function ectoSchemas(f, text) {
  const lines = text.split("\n"), mods = exModsIn(text), { expand } = exScope(exStrip(text));
  let at = 0;
  for (const [i, line] of lines.entries()) {
    const m = line.match(/^(\s*)schema\s*\(?\s*"(\w+)"/);
    if (m) {
      const sym = mods.filter((x) => x.at <= at).pop()?.name, head = text.slice(mods.filter((x) => x.at <= at).pop()?.at || 0, at);
      const pk = head.match(/@primary_key\s+(false|\{\s*:(\w+)\s*,\s*:?([\w.]+))/);
      const cols = pk?.[1] === "false" ? [] : [{ n: pk?.[2] || "id", t: pk?.[3] || "id", k: "pk" }], refs = [];
      for (const raw of lines.slice(i + 1)) {
        if (new RegExp(`^${m[1]}end\\b`).test(raw)) break;
        const t = raw.trim(), opt = (k) => (t.match(new RegExp(`\\b${k}:\\s*:?(\\w+)`)) || [])[1];
        let c;
        if ((c = t.match(/^field\(?\s*:(\w+)\s*(?:,\s*(\{[^}]*\}|[:\w.]+))?/)) && opt("virtual") !== "true")
          cols.push({ n: opt("source") || c[1], t: (c[2] || "string").replace(/^:/, ""), k: c[1] === pk?.[2] || opt("primary_key") === "true" ? "pk" : "" });
        else if ((c = t.match(/^belongs_to\(?\s*:(\w+)\s*,\s*([A-Z][\w.]*)/))) {
          refs.push(expand(c[2]));
          if (opt("define_field") !== "false") cols.push({ n: opt("foreign_key") || `${c[1]}_id`, t: "→ " + c[2].split(".").pop(), k: "fk" });
        } else if ((c = t.match(/^embeds_(?:one|many)\(?\s*:(\w+)/))) cols.push({ n: c[1], t: "embed", k: "" });
        else if (/^timestamps\b/.test(t)) cols.push(...exStamps(t));
      }
      addTable({ name: m[2], columns: cols, refs, file: f, sym, ecto: true });
    }
    at += line.length + 1;
  }
}
// Ecto migrations, replayed in file order: create / alter / drop / rename table, and add / modify / remove columns.
// `def down` is skipped. Tables that a schema also declares merge into it.
function ectoMigrations(migs) {
  const live = new Map(), tab = (s) => (s.match(/table\(\s*(?::"?|")(\w+)/) || [])[1];
  const open = (name, f) => live.get(name) || live.set(name, { cols: new Map(), refs: new Set(), file: f }).get(name);
  for (const f of migs) {
    let cur = null, curIndent = "", skip = null;
    const lines = src.get(f).split("\n");
    for (let li = 0; li < lines.length; li++) {
      const raw = lines[li], indent = raw.match(/^\s*/)[0];
      let t = raw.trim();
      if (skip !== null) { if (indent === skip && /^end\b/.test(t)) skip = null; continue; }
      if (/^def\s+down\b/.test(t)) { if (/\bdo\s*$/.test(t)) skip = indent; continue; }
      if (cur && indent === curIndent && /^end\b/.test(t)) { cur = null; continue; }
      let m;
      if ((m = t.match(/^(create(?:_if_not_exists)?|alter)\s*\(?\s*table\(/))) {
        // mix format breaks a long call: `create table(:users,` / `primary_key: false` / `) do`
        while (li + 1 < lines.length && (t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) t += " " + lines[++li].trim();
        const name = tab(t); if (!name) continue;
        const fresh = !live.has(name); cur = open(name, f); curIndent = indent;
        if (m[1] !== "alter" && fresh && !/primary_key:\s*false/.test(t)) cur.cols.set("id", { n: "id", t: "id", k: "pk" });
        if (!/\bdo\s*$/.test(t)) cur = null;
        continue;
      }
      if (/^drop(?:_if_exists)?\s*\(?\s*table\(/.test(t)) { live.delete(tab(t)); continue; }
      if ((m = t.match(/^rename\s*\(?\s*table\(\s*(?::"?|")(\w+)"?\s*\)\s*,\s*to:\s*table\(\s*(?::"?|")(\w+)/))) {
        if (live.has(m[1])) { live.set(m[2], live.get(m[1])); live.delete(m[1]); for (const x of live.values()) if (x.refs.delete(m[1])) x.refs.add(m[2]); }
        continue;
      }
      if ((m = t.match(/^rename\s*\(?\s*table\(\s*(?::"?|")(\w+)"?\s*\)\s*,\s*:(\w+)\s*,\s*to:\s*:(\w+)/))) {
        const x = live.get(m[1]), c = x?.cols.get(m[2]); if (c) { x.cols.delete(m[2]); x.cols.set(m[3], { ...c, n: m[3] }); }
        continue;
      }
      if (!cur) continue;
      if ((m = t.match(/^(add(?:_if_not_exists)?|modify)\(?\s*:(\w+)\s*,\s*(.*)$/))) {
        const ref = (m[3].match(/^references\(\s*(?::"?|")(\w+)/) || [])[1];
        if (ref) cur.refs.add(ref);
        cur.cols.set(m[2], { n: m[2], t: ref ? "→ " + ref : (m[3].match(/^(\{[^}]*\}|:?\w+)/) || [, "?"])[1].replace(/^:/, ""), k: /primary_key:\s*true/.test(m[3]) ? "pk" : ref ? "fk" : "" });
      } else if ((m = t.match(/^remove(?:_if_exists)?\(?\s*:(\w+)/))) cur.cols.delete(m[1]);
      else if (/^timestamps\b/.test(t)) for (const c of exStamps(t)) cur.cols.set(c.n, c);
    }
  }
  for (const [name, x] of live) addTable({ name, columns: [...x.cols.values()], refs: [...x.refs], file: x.file });
}
ectoMigrations(files.filter((f) => f.endsWith(".exs") && /^\s*use\s+Ecto\.Migration\b/m.test(src.get(f))).sort((a, b) => path.basename(a).localeCompare(path.basename(b))));
// SQL migrations and Prisma schemas live outside the code files.
const schemaFiles = repoFiles.filter((f) => /\.(sql|prisma)$/.test(f));
// SQL CREATE TABLE: in .sql files, and in strings inside JS and Python code (node:sqlite, sqlite3, raw drivers).
function sqlTables(f, text) {
  for (const m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:["`]?\w+["`]?\.)?["`]?(\w+)["`]?\s*\(/gi)) {
    const cols = [], refs = [];
    for (const part of topLevel(block(text, m.index + m[0].length - 1))) {
      const r = part.match(/references\s+(?:["`]?\w+["`]?\.)?["`]?(\w+)/i); if (r) refs.push(r[1]);
      if (/^(constraint|primary\s+key|foreign\s+key|unique|check|exclude)\b/i.test(part)) continue;
      const c = part.match(/^["`]?(\w+)["`]?\s+([\w]+(?:\s*\([^)]*\))?)/); if (!c) continue;
      cols.push({ n: c[1], t: c[2].toLowerCase(), k: /primary\s+key/i.test(part) ? "pk" : r ? "fk" : "" });
    }
    addTable({ name: m[1], columns: cols, refs, file: f, sql: true });
  }
}
for (const f of files) if (langOf(f) === "js" || langOf(f) === "py") sqlTables(f, src.get(f));
for (const f of schemaFiles.sort()) {
  const text = fs.readFileSync(path.join(repo, f), "utf8");
  if (f.endsWith(".sql")) sqlTables(f, text);
  if (f.endsWith(".prisma")) for (const m of text.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const cols = [], refs = [];
    for (const line of m[2].split("\n")) {
      const c = line.trim().match(/^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/); if (!c || c[1].startsWith("@@")) continue;
      if (/@relation/.test(c[5])) { refs.push(c[2]); continue; }
      if (c[3]) continue;
      cols.push({ n: (c[5].match(/@map\("(\w+)"\)/) || [])[1] || c[1], t: c[2], k: /@id\b/.test(c[5]) ? "pk" : "" });
    }
    addTable({ name: (m[2].match(/@@map\("(\w+)"\)/) || [])[1] || m[1], columns: cols, refs, file: f, sym: m[1] });
  }
}
// refs can name a table, a Drizzle variable or a JPA/Prisma class: normalise to table names
const bySym = new Map([...tables.values()].flatMap((t) => [t.sym, ...(t.alsoSyms || [])].filter(Boolean).map((s) => [s, t.name])));
for (const t of tables.values()) t.refs = [...new Set(t.refs.map((r) => (tables.has(r) ? r : bySym.get(r))).filter((r) => r && r !== t.name))];

// 4. A file's own summary: its opening comment or docstring, first sentence.
// Legal banners are skipped whatever their first word ("ACME CONFIDENTIAL … Copyright (c) …"), but a summary that just
// mentions licences ("Checks license keys") is kept. "summaryIgnore" (a regex, case-insensitive) drops the rest.
const COMMENT = /^(?:\/\*\*?([\s\S]*?)\*\/|((?:\/\/[^\n]*\n?)+)|"""([\s\S]*?)"""|'''([\s\S]*?)'''|((?:#[^\n]*\n?)+))/;
const BANNER = /^(copyright|licen[cs]e|spdx)|copyright\s*(\(c\)|©|\d{4})|©|all rights reserved|confidential|proprietary|licensed under|spdx-license|permission is hereby granted|this file is part of/i;
// Comments for tools, not people: lint and type-check switches, editor modelines, coverage hints.
const DIRECTIVE = /^(eslint|deno-lint|deno-fmt|tslint|jshint|jslint|biome-ignore|prettier-ignore|istanbul|c8|@ts-|ts-(no)?check|global |noinspection|pylint|mypy|type:|noqa|flake8|pragma|fmt:|-\*-|vim?:|@flow|@jsx|@refresh|@vitest-environment|@jest-environment|phpcs:|phpstan-|psalm-|<auto-generated|ReSharper (?:disable|restore)|swiftlint:|swiftformat:|swift-format-ignore|sourcery:|periphery:)/; // lowercase, as tools write them: "Global …" is prose
const DOC_TAG = /^@(description|file|fileoverview|overview)\b:?\s*/i;
let summaryIgnore = null;
try { if (model.summaryIgnore) summaryIgnore = new RegExp(model.summaryIgnore, "i"); }
catch (e) { console.error(`summaryIgnore isn't a valid regex: ${e.message}`); process.exit(1); }
// #[ORM\Entity( options: [ 'a' ] )]: code, though it starts like a # comment. Brackets nest, and strings may hold one.
const PHP_STR = String.raw`'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"`;
const phpBrackets = (depth) => String.raw`\[(?:[^\[\]'"]|${PHP_STR}${depth ? "|" + phpBrackets(depth - 1) : ""})*\]`;
const PHP_ATTR = new RegExp(String.raw`^(?:[ \t]*#${phpBrackets(4)})+`, "gm");
// defined( 'ABSPATH' ) || exit;  or  if ( ! defined( 'ABSPATH' ) ) exit;  (or { exit; }), with the comment that explains it,
// after it on the same line or on the line above.
const PHP_GUARD = /(?:^[ \t]*(?:\/\/|#)[^\n]*\b(?:(?:accessed|called|loaded) directly|direct (?:file )?access)\b[^\n]*\n)?^[ \t]*(?:!?\s*\\?defined\s*\([^)]*\)\s*(?:\|\||&&|or\b|and\b)\s*(?:exit|die)\b[^;]*;|if\s*\(\s*!\s*\\?defined\s*\([^)]*\)\s*\)\s*(?:\{[^}]*\}|(?:exit|die|return)\b[^;]*;))(?:[ \t]*(?:(?:\/\/|#)[^\n]*|\/\*[^\n]*?\*\/))?/gim;
// [Obsolete("x")], [Route("a/[controller]")]: attribute lines above a type, one level of brackets inside, strings allowed
const CS_ATTR = /^[ \t]*\[(?:[^\[\]"]|"(?:\\.|[^"\\])*"|\[[^\[\]]*\])*\][ \t]*$/gm;
// A run of /// lines becomes one // line: the text of <summary> (or all of it), crefs as their last name, tags dropped.
// A /** */ block that holds XML doc tags is read the same way.
const csDocs = (body) => body.replace(/(?:^[ \t]*\/\/\/[^\n]*(?:\n|$))+|^[ \t]*\/\*\*(?:(?!\*\/)[\s\S])*?<summary>[\s\S]*?\*\//gm, (run) => {
  let t = run.startsWith("/**") || /^\s*\/\*\*/.test(run) ? run.replace(/^\s*\/\*\*|\*\/\s*$/g, "").replace(/^[ \t]*\* ?/gm, "") : run.replace(/^[ \t]*\/\/\/ ?/gm, "");
  const s = t.match(/<summary>([\s\S]*?)<\/summary>/i);
  if (s) t = s[1];
  t = t.replace(/<(see|seealso)\b[^>]*?(?<!\/)>([\s\S]*?)<\/\1>/g, "$2") // <see cref="Foo">the foo client</see>: its text
    .replace(/<(?:see|seealso)\s+href="([^"]*)"\s*\/>/g, "$1")
    .replace(/<(?:see|seealso|paramref|typeparamref)\s+(?:cref|langword|name)="(?:\w:)?([^"]*)"\s*\/>/g, (m, x) => x.replace(/\{.*\}|\(.*\)/g, "").split(".").pop())
    .replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  return t ? `// ${t}\n` : "";
});
// The licence blocks swift.org projects open with, each between two "//===----…===//" rules ("-*- swift -*-" in the first).
const SW_LICENSE = /^(?:\s*\/\/={3}[^\n]*\n(?:\/\/[^\n]*\n)*?\/\/={3}[^\n]*\n)+/;
// Xcode's file header: an optional "//" line, "//  Foo.swift" (the file's name, not a sentence that ends in one), then its
// other "//" lines (not "///" docs) up to the gap.
const SW_HEADER = /^\s*(?:\/\/[ \t]*\r?\n)?\/\/(?:[ \t]{2,}\S[^\n]*?|[ \t]*[^\s/]+)\.swift[ \t]*\r?\n(?:\/\/(?!\/)[^\n]*\n)*/;
// Lines no summary should come from: the swift-tools-version line and the sentence `swift package init` writes under it,
// `// MARK:` lines, and tool directives (`// swiftlint:disable all`, also just above a `///` doc).
const SW_NOT_SUMMARY = /^[ \t]*\/\/ ?swift-tools-version[^\n]*$|^[ \t]*\/\/ The swift-tools-version declares[^\n]*$|^[ \t]*\/\/[ \t]*MARK:[^\n]*$|^[ \t]*\/\/[ \t]*(?:swiftlint:|swiftformat:|swift-format-ignore|sourcery:|periphery:)[^\n]*$/gim;
// A run of // comments (not /// docs) that opens a line by saying the file is generated ("Generated using Sourcery",
// "DO NOT EDIT") goes as a whole, as the banner it is.
const SW_GENERATED = /^[ \t]*\/\/\/*[ \t]*(?:@generated\b|this (?:file|code|source)(?: (?:is|was|has been))?(?: automatically| auto-?)? ?generated\b|(?:automatically|auto-?) ?generated\b|generated (?:by|with|using|from|file)\b|code generated\b|do not edit\b)/i;
function swDropGenerated(body) {
  const ls = body.split("\n"), comment = (l) => /^[ \t]*\/\/(?!\/(?!\/))/.test(l);
  for (let i = 0; i < ls.length; i++) {
    if (!comment(ls[i])) continue;
    let j = i;
    while (j < ls.length && comment(ls[j])) j++;
    if (ls.slice(i, j).some((l) => SW_GENERATED.test(l))) ls.fill("", i, j);
    i = j - 1;
  }
  return ls.join("\n");
}
// Import lines and the attribute lines just above them (`@testable` on a line of its own), in one pass over the lines.
function swDropImports(body) {
  const out = [];
  let attrs = [];
  for (const l of body.split("\n")) {
    if (/^[ \t]*(?:@\w+(?:\([^)\n]*\))?[ \t]*)+\r?$/.test(l)) attrs.push(l);
    else if (/^[ \t]*(?:@\w+(?:\([^)\n]*\))?[ \t]+)*(?:(?:public|package|internal|fileprivate|private)[ \t]+)?import[ \t]/.test(l)) { attrs = []; out.push(""); }
    else { for (const a of attrs) out.push(a); out.push(l); attrs = []; }
  }
  for (const a of attrs) out.push(a);
  return out.join("\n");
}
function summaryOf(f, text) {
  let body = text.replace(/^\s*(["']use (client|server)["'];?\s*)/, "");
  if (langOf(f) === "js") body = body.replace(/^\s*import[\s\S]*?from\s*["'][^"']+["'];?|^\s*import\s*["'][^"']+["'];?/gm, "");
  else if (langOf(f) === "rs") body = body.replace(/^\s*#!?\[[^\n]*\]\s*$/gm, "").replace(/^\s*(pub\s+)?(use|mod|extern\s+crate)\s[^;{]*;\s*$/gm, "");
  else if (langOf(f) === "go") body = body.replace(/^\/\/(go:build|\s*\+build|\s*Code generated)[^\n]*$/gm, "").replace(/^import\s*\([^)]*\)/m, "").replace(/^\s*(package|import)\s[^\n]*$/gm, "");
  // PHP: the description sits on the class, below the open tag, declare(), namespace and use lines, attributes and the
  // "direct access" guard WordPress files start with.
  else if (langOf(f) === "php") body = body.replace(/^#![^\n]*\n/, "").replace(/^\s*<\?php\b/i, "").replace(PHP_ATTR, "").replace(PHP_GUARD, "").replace(/^\s*declare\s*\([^)]*\)\s*;|^\s*(namespace|use)\s[^;{]*(\{[^}]*\})?\s*;/gm, "");
  // C#: the <summary> of the first type, below usings, the namespace line, #nullable and attributes
  else if (langOf(f) === "cs") body = csDocs(body.replace(/^\uFEFF/, "").replace(/^\s*\/\/\s*<copyright\b[\s\S]*?<\/copyright>[^\n]*\n?/, "").replace(/^[ \t]*#[^\n]*$/gm, "").replace(/^[ \t]*(?:global\s+)?using\s[^;\n]*;[ \t]*$/gm, "")
    .replace(/^[ \t]*namespace\s[^;{\n]*;?[ \t]*$/gm, "").replace(/^\s*\{[ \t]*$/m, "").replace(CS_ATTR, ""));
  else if (langOf(f) === "ex") { // the @moduledoc, else the comments above or just inside the first defmodule
    const d = text.match(/@moduledoc\s+~?[sS]?("""[\s\S]*?"""|"(?:\\.|[^"\\])*")/);
    body = d ? (d[1].startsWith('"""') ? d[1] : `"""${d[1].slice(1, -1)}"""`) : f.endsWith(".heex") ? "" : body.replace(/^\s*defmodule[^\n]*\n/, "");
  }
  // Swift: below the swift.org licence blocks or the header Xcode writes into a new file ("//  Foo.swift", the project,
  // "Created by …", a copyright), imports (attributed or access-levelled) and the #if lines around them.
  else if (langOf(f) === "swift") body = swDropImports(swDropGenerated(body.replace(/^\uFEFF/, "").replace(/^#![^\n]*\n/, "")).replace(SW_NOT_SUMMARY, "")
    .replace(SW_LICENSE, "").replace(SW_HEADER, "").replace(/^[ \t]*#(?:if|elseif|else|endif)\b[^\n]*$/gm, "")).replace(SW_LICENSE, "");
  else body = body.replace(/^\s*(package|import|from)\s[^\n]*$/gm, "").replace(/^#![^\n]*$/m, "");
  // A PHP docblock often opens with a line that only repeats the declaration ("Class OrderSync"): not a summary.
  const label = langOf(f) === "php" ? /^(?:(?:abstract|final)\s+)?(?:class|interface|trait|enum)\s+[\w\\]+\.?$/i : null;
  // The run of comments at the top (annotations between them allowed), up to the first code.
  const blocks = [];
  for (let rest = body; blocks.length < 6; ) {
    rest = rest.replace(/^\s*(@\w+(\([^)]*\))?\s*)+(?=\/\*)/, "").trimStart();
    const m = rest.match(COMMENT);
    if (!m) break;
    let ls = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]).split("\n").map((l) => l.trim().replace(/^(\/\/+!?|\*|#+)\s?/, "")).filter((l) => !label?.test(l.trim()));
    // A WordPress plugin or theme header is a list of fields: its Description is the sentence.
    if (label && ls.some((l) => /^(Plugin|Theme) Name:/i.test(l))) ls = [(ls.find((l) => /^Description:/i.test(l)) || "").replace(/^Description:\s*/i, "")];
    blocks.push(ls);
    rest = rest.slice(m[0].length);
  }
  const flat = (ls) => ls.filter((l) => !/^[-=*#/_~+ ]+$/.test(l)).join(" ").replace(/\s+/g, " ").trim(); // no ----- rules
  const first = (t) => { const dot = t.search(/[.!?](\s|$)/); return dot > 15 ? t.slice(0, dot + 1) : t; };
  // Judged on the sentence that would show: a real summary may credit someone's MIT code further down.
  // Banners say so up front; a description that credits ported code mid-sentence keeps its place.
  const skip = (t) => BANNER.test(first(t).slice(0, 60)) || DIRECTIVE.test(t) || summaryIgnore?.test(first(t));
  let s = "";
  // A doc tag says what the file is for: @description (ApexDoc, JSDoc), @file / @fileoverview / @overview.
  for (const ls of blocks) {
    const i = ls.findIndex((l) => DOC_TAG.test(l));
    if (i < 0) continue;
    const end = ls.findIndex((l, j) => j > i && l.startsWith("@"));
    const t = flat([ls[i].replace(DOC_TAG, ""), ...ls.slice(i + 1, end < 0 ? undefined : end)]);
    if (t && !skip(t)) { s = t; break; }
  }
  // Otherwise the first comment that isn't a legal banner or ignored.
  // Past the first comment, a label ("Validation Rules", "IsLabel") isn't a summary: ask for three words.
  if (!s) for (const [i, ls] of blocks.entries()) { const t = flat(ls.filter((l) => !l.startsWith("@"))); if (t && !skip(t) && (i === 0 || t.split(" ").length >= 3)) { s = t; break; } }
  s = first(s);
  if (s.length > 120) s = s.slice(0, 117).replace(/\s\S*$/, "") + "…";
  if (!s && model.framework === "next" && f.startsWith("app/")) {
    const route = "/" + f.slice(4).replace(/(^|\/)(page|route|layout)\.tsx?$/, "").replace(/\.(tsx?|mts)$/, "");
    if (/page\.tsx$/.test(f)) s = `Page at ${route}`; else if (/route\.tsx?$/.test(f)) s = `Route ${route}`;
  }
  return s;
}

// 5. Edges: file -> file, file -> outside service, plus the model's own links.
const externals = [...nodes.values()].filter((n) => n.detect);
const fileEdges = new Map();
const addEdge = (s, t, label, w = 1) => {
  if (!s || !t || s === t) return;
  const k = s + "|" + t, e = fileEdges.get(k) || fileEdges.set(k, { s, t, w: 0, labels: new Set() }).get(k);
  e.w += w; if (label) e.labels.add(label);
};
const fid = (f) => "f:" + f;
const labelFor = (from, to) => { for (const r of model.labels || []) if (globRe(r.from).test(from) && globRe(r.to).test(to) && (!r.contains || src.get(from).includes(r.contains))) return r.label; return null; };
const usedExternal = new Set();
for (const f of files) {
  if (!owner.has(f)) continue;
  const text = src.get(f), { local, external } = scanImports(f, text);
  for (const r of local) if (owner.has(r)) addEdge(fid(f), fid(r), labelFor(f, r));
  for (const x of externals) {
    const d = x.detect;
    const byPkg_ = (d.packages || []).some((p) => external.some((k) => globRe(p).test(k)));
    const byHost = d.hosts && new RegExp(`https?://[^\\s"'\`]*(${d.hosts})`).test(text);
    const byText = d.text && new RegExp(d.text).test(text);
    if (byPkg_ || byHost || byText) { addEdge(fid(f), x.id, d.label || "HTTPS"); usedExternal.add(x.id); }
  }
  if (model.framework === "next" && f.startsWith("app/") && !f.startsWith("app/api/"))
    for (const m of text.matchAll(/['"`]\/api\/([a-z0-9-]+)/g)) {
      const target = files.find((g) => g.startsWith(`app/api/${m[1]}/`) && /route\.tsx?$/.test(g));
      if (target) addEdge(fid(f), fid(target), "HTTP");
    }
}
// Code -> table: Drizzle tables imported by name, Supabase .from("t"), JPA repositories and entities.
const tid = (name) => "t:" + name;
const drizzleFiles = new Set([...tables.values()].filter((t) => t.symRefs).map((t) => t.file));
const repoOf = new Map([...tables.values()].filter((t) => t.entity).map((t) => [t.sym + "Repository", t.name]));
for (const f of files) {
  if (!owner.has(f) || !tables.size) continue;
  const text = src.get(f);
  if (langOf(f) === "js") {
    for (const m of text.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const hit = jsImports(f, `import x from "${m[2]}"`).local[0];
      if (!hit || !drizzleFiles.has(hit)) continue;
      for (const nm of m[1].split(",").map((x) => x.trim().split(/\s+as\s+/)[0].replace(/^type\s+/, ""))) if (bySym.has(nm) && tables.get(bySym.get(nm)).file === hit) addEdge(fid(f), tid(bySym.get(nm)), "SQL");
    }
    for (const m of text.matchAll(/\.from\(\s*["'](\w+)["']\s*\)/g)) if (tables.has(m[1])) addEdge(fid(f), tid(m[1]), "SQL");
  }
  if (langOf(f) === "ex") { // Ecto: the schema module maps its table, code that names the module uses it
    const ex = new Set(scanImports(f, text).local);
    for (const t of tables.values()) if (t.ecto) {
      const mine = t.exFiles.has(f);
      if (mine || [...t.exFiles].some((x) => ex.has(x))) addEdge(fid(f), tid(t.name), mine ? "maps" : "Ecto");
    }
    for (const m of text.matchAll(/\bfrom\(?\s*\w+\s+in\s+"(\w+)"/g)) if (tables.has(m[1])) addEdge(fid(f), tid(m[1]), "Ecto");
  }
  if (langOf(f) === "js" || langOf(f) === "py" || langOf(f) === "ex") // raw SQL in strings: SELECT … FROM t, INSERT INTO t, UPDATE t, JOIN t
    for (const m of text.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN|TABLE)\s+["`]?(\w+)/g)) if (tables.has(m[1])) addEdge(fid(f), tid(m[1]), "SQL");
  if (langOf(f) === "cs") // raw SQL in C# strings (Dapper, Npgsql): only the strings, so a comment that shows a query doesn't count
    for (const s of (csInfo.get(f) || csWalk(text)).strings) for (const m of s.matchAll(/\b(?:FROM|INTO|UPDATE|JOIN|TABLE)\s+(?:[\["`]?\w+[\]"`]?\.)?[\["`]?(\w+)/g)) if (tables.has(m[1])) addEdge(fid(f), tid(m[1]), "SQL");
  if (langOf(f) === "rs") { // SeaORM entities, and table names after a SQL keyword inside string literals (sqlx and friends)
    for (const m of text.matchAll(/\btable_name\s*=\s*"(\w+)"/g)) if (tables.has(m[1])) addEdge(fid(f), tid(m[1]), "maps");
    for (const s of rsStrip(text).matchAll(/"(?:\\.|[^"\\])*"/g)) for (const m of s[0].matchAll(/\b(?:from|join|into|update)\s+(?:\w+\.)?(\w+)/gi)) if (tables.has(m[1])) addEdge(fid(f), tid(m[1]), "SQL");
  }
  if (langOf(f) === "jvm") {
    for (const t of tables.values()) if (t.entity && t.file === f) addEdge(fid(f), tid(t.name), "maps");
    for (const [r, name] of repoOf) if (new RegExp(`\\b${r}\\b`).test(text) && tables.get(name).file !== f) addEdge(fid(f), tid(name), "JPA");
  }
}
const refOf = (r) => (nodes.has(r) ? r : fileSet.has(r) ? fid(r) : null);
const warnings = [];
for (const l of model.links || []) {
  const s = refOf(l.from), tos = l.to.includes("*") ? files.filter((f) => globRe(l.to).test(f)).map(fid) : [refOf(l.to)];
  if (!s) warnings.push(`link from unknown "${l.from}"`);
  for (const t of tos) if (t) addEdge(s, t, l.label, l.weight || 10); else warnings.push(`link to unknown "${l.to}"`);
  if (nodes.has(l.from)) usedExternal.add(l.from); if (nodes.has(l.to)) usedExternal.add(l.to);
}

// Notes: one-liners the model supplies for files without their own comment; keys match the end of the path.
const noteFor = (f) => { for (const [k, v] of Object.entries(model.notes || {})) if (f === k || f.endsWith("/" + k)) return v; return ""; };
// 6. File nodes under their groups; counts bubble up.
// A file box is named by its path inside the group's common folder, as long as that's short (4 parts, 32 characters).
// Longer paths shrink to folder + name, or the class name alone for JVM/Apex files (Module/src/main/java/com/acme/…).
// Only clashing names reach further up, with "…" for what's skipped: "webapp/…/Startup". The JVM layout folders
// (src/main/java) never count, generic names (index, page, route, __init__) keep their folder, and a prefix every top-level module shares
// ("OrderService-") is dropped. The full path stays in the tooltip.
const JVM_LAYOUT = /(^|\/)src\/(main|test)\/(java|kotlin|scala|groovy|resources)(?=\/)/;
const GENERIC = /^(index|page|layout|route|loading|error|template|default|not-found|mod|main|doc|__init__|__main__|package-info|\+page|\+layout|\+server)$/i;
const tops = [...new Set([...owner.keys()].filter((f) => f.includes("/")).map((f) => f.split("/")[0]))];
let modPre = tops.length > 1 ? tops.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); }) : "";
modPre = modPre.slice(0, Math.max(modPre.search(/[-_.][^-_.]*$/) + 1, 0)); // cut back to a separator
if (modPre.length < 3 || tops.includes(modPre.replace(/[-_.]$/, ""))) modPre = "";
const segsOf = (f) => {
  const s = f.replace(/\.\w+$/, "").replace(JVM_LAYOUT, "").split("/");
  if (modPre && s.length > 1 && s[0].startsWith(modPre)) s[0] = s[0].slice(modPre.length);
  return s;
};
const SHORT = { parts: 4, chars: 32 };
const JVM_FILE = /\.(java|kt|scala|groovy|cls|trigger)$/; // the class name is the identity: no folder unless it clashes
function fileNames(list) {
  const segs = new Map(list.map((f) => [f, segsOf(f)]));
  // folders every file in the group shares are left out, as before
  let common = Infinity;
  const all = [...segs.values()];
  for (const s of all) { let i = 0; while (i < s.length - 1 && i < all[0].length - 1 && s[i] === all[0][i]) i++; common = Math.min(common, i); }
  // the tail a name starts from: the path inside the group if short, else folder + name; generic names keep folders
  const short = (s) => s.length - common <= SHORT.parts && s.slice(common).join("/").length <= SHORT.chars;
  // one style per group for JVM files: if any of them shrinks to its class name, they all do
  const jvmShrinks = [...segs].some(([f, s]) => JVM_FILE.test(f) && !short(s));
  const tailOf = (s, f) => {
    const rel = s.length - common, jvm = JVM_FILE.test(f);
    let t = jvm && jvmShrinks ? 1 : short(s) ? rel : jvm ? 1 : Math.min(2, rel);
    if (t === 1 && GENERIC.test(s[s.length - 1]) && s.length > 1) t = 2;
    while (t > 1 && t < s.length && /^[[(@]/.test(s[s.length - t])) t++; // keep [param], (group), @slot folders with their parent
    return t;
  };
  const name = new Map(), byTail = new Map();
  for (const [f, s] of segs) { const t = tailOf(s, f), k = s.slice(-t).join("/"); name.set(f, k); (byTail.get(k) || byTail.set(k, []).get(k)).push([f, s, t]); }
  for (const [k, clash] of byTail) {
    if (clash.length < 2) continue;
    for (const [f, s, t] of clash) {
      let pick = null;
      for (let d = t + 1; d <= s.length && !pick; d++) if (clash.every(([g, o]) => g === f || o[o.length - d] !== s[s.length - d])) pick = d;
      if (!pick) name.set(f, s.join("/"));
      else name.set(f, pick === t + 1 ? s.slice(-pick).join("/") : `${s[s.length - pick]}/…/${k}`);
    }
  }
  // still the same (pathological layouts): fall back to the whole path
  const seen = new Map(); for (const n of name.values()) seen.set(n, (seen.get(n) || 0) + 1);
  for (const [f, n] of name) if (seen.get(n) > 1) name.set(f, f.replace(/\.\w+$/, ""));
  return name;
}
const byGroup = new Map();
for (const [f, g] of owner) (byGroup.get(g) || byGroup.set(g, []).get(g)).push(f);
for (const [g, list] of byGroup) {
  const dirs = list.map((f) => f.split("/").slice(0, -1));
  let common = dirs[0];
  for (const d of dirs) { let i = 0; while (i < common.length && common[i] === d[i]) i++; common = common.slice(0, i); }
  const pre = common.length ? common.join("/") + "/" : "";
  const names = fileNames(list);
  for (const f of list.sort()) {
    const text = src.get(f);
    nodes.set(fid(f), { id: fid(f), parent: g, name: names.get(f), summary: noteFor(f) || summaryOf(f, text), kind: "file", path: f, lines: text.split("\n").length, depth: nodes.get(g).depth + 1 });
  }
  if (pre) nodes.get(g).paths = [pre];
}
if (tables.size) {
  const stores = [...nodes.values()].filter((n) => n.kind === "datastore");
  const store = stores.find((n) => model.tables === n.id) || stores.find((n) => (findModel(n.id) || {}).tables) || stores[0];
  if (!store) warnings.push(`${tables.size} tables found but the model has no datastore to put them in`);
  else {
    const own = [...nodes.values()].filter((n) => n.parent === store.id && n.kind === "file");
    if (own.length) {
      const cid = store.id + "-code";
      nodes.set(cid, { id: cid, parent: store.id, name: "Schema code", summary: "Table definitions and the database client", kind: "group", depth: store.depth + 1, paths: store.paths });
      for (const n of own) { n.parent = cid; n.depth++; }
    }
    for (const t of tables.values()) {
      nodes.set(tid(t.name), { id: tid(t.name), parent: store.id, name: t.name, summary: "", kind: "table", columns: t.columns, path: t.file, depth: store.depth + 1 });
      for (const r of t.refs) addEdge(tid(t.name), tid(r), "", 2);
    }
    store.tables = tables.size;
  }
}
// a file that reaches named tables doesn't also need an arrow to the schema file that declares them
const toTables = new Set([...fileEdges.values()].filter((e) => e.t.startsWith("t:")).map((e) => e.s));
for (const e of [...fileEdges.values()]) if ((!nodes.has(e.s) || !nodes.has(e.t)) || (toTables.has(e.s) && drizzleFiles.has(e.t.slice(2)))) fileEdges.delete(e.s + "|" + e.t);
const kids = new Map();
for (const n of nodes.values()) if (n.parent) (kids.get(n.parent) || kids.set(n.parent, []).get(n.parent)).push(n.id);
(function tally(id) {
  const n = nodes.get(id);
  if (n.kind === "file") { n.files = 1; return; }
  if (n.kind === "table") { n.files = 0; n.lines = 0; return; }
  n.files = 0; n.lines = 0;
  for (const c of kids.get(id) || []) { tally(c); const k = nodes.get(c); n.files += k.files || 0; n.lines += k.lines || 0; }
})(model.root.id);
for (const n of nodes.values()) delete n.detect;
for (const r of leafRules) if (!byGroup.has(r.id)) warnings.push(`group "${r.id}" owns no files`);
for (const x of externals) if (!usedExternal.has(x.id)) warnings.push(`outside service "${x.id}" is never used`);

// 6b. History: the last N commits (first parent), each change placed on the map, arrows that appeared or went away,
// and the diffs in a side file the page loads only when asked. Off with --no-history; --commits N, --since DATE.
const argVal = (k) => { const i = args.indexOf(k); return i > -1 ? args[i + 1] : null; };
// core.quotepath=false: otherwise --numstat and diff headers print "caf\303\251.js", which matches no file on the map.
const git = (a, input) => { const r = spawnSync("git", ["-C", repo, "-c", "core.quotepath=false", ...a], { input, maxBuffer: 1 << 30 }); return r.status === 0 ? r.stdout : null; };
let history = null, coupling = [];
const diffs = {};
if (!args.includes("--no-history") && git(["rev-parse", "--git-dir"])) {
  const n = +(argVal("--commits") || 100), since = argVal("--since");
  const log = git(["log", "--first-parent", "--diff-merges=first-parent", "-M", `-n${n}`, ...(since ? [`--since=${since}`] : []), "--format=%x1e%H%x1f%h%x1f%aN%x1f%aI%x1f%s", "--numstat", "--summary"]).toString();
  const placeOf = (p) => (owner.has(p) ? fid(p) : (leafRules.find((r) => r.res.some((re) => re.test(p))) || {}).id || null);
  // Fill c.files from `--numstat --summary` lines; changes outside the map only count.
  const readChanges = (c, rest) => {
    const created = new Set(), deleted = new Set();
    for (const line of rest) {
      const m = line.match(/^ (create|delete) mode \d+ (.+)$/); if (m) (m[1] === "create" ? created : deleted).add(m[2]);
    }
    for (const line of rest) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/); if (!m) continue;
      let p = m[3], from = null;
      const br = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/), plain = p.match(/^(.+) => (.+)$/);
      if (br) { from = (br[1] + br[2] + br[4]).replace(/\/\//g, "/"); p = (br[1] + br[3] + br[4]).replace(/\/\//g, "/"); }
      else if (plain) { from = plain[1]; p = plain[2]; }
      const node = placeOf(p) || (from && placeOf(from));
      if (!node) { c.out++; continue; }
      c.files.push({ p, n: node, add: +m[1] || 0, del: +m[2] || 0, st: created.has(p) ? "A" : deleted.has(p) ? "D" : from ? "R" : "M", ...(from ? { from } : {}) });
    }
  };
  const commits = [];
  for (const rec of log.split("\x1e").slice(1)) {
    const [head, ...rest] = rec.split("\n");
    const [h, sh, a, d, subj] = head.split("\x1f");
    const c = { h, sh, a, d, s: subj, files: [], out: 0, edges: { add: [], del: [] } };
    Object.defineProperties(c, { base: { value: h + "^" }, head: { value: h } });
    readChanges(c, rest);
    commits.push(c);
  }
  commits.reverse(); // oldest first, left to right
  // Hotspots and change coupling, from the commits above (not the agent turns). Walking newest first, a rename sends
  // the old path's changes to the file's name today. On each file box: `revs`, the commits that changed it, and
  // `churn`, the lines added and removed. Change coupling: files that are often committed together (at least
  // --coupling-min times, default 3, and in at least half their commits on average) but have no import between them.
  // Commits that touch more than 30 files on the map (formatting, renames, vendored code) say nothing about coupling.
  const alias = new Map(), revs = new Map(), churn = new Map(), together = new Map(), authors = new Map();
  for (let i = commits.length - 1; i >= 0; i--) {
    const now = new Set();
    for (const f of commits[i].files) {
      const p = alias.get(f.p) || f.p;
      if (f.from) alias.set(f.from, p);
      if (!owner.has(p)) continue;
      now.add(p); churn.set(p, (churn.get(p) || 0) + f.add + f.del);
      if (model.owners === true) { const m = authors.get(p) || authors.set(p, new Map()).get(p); m.set(commits[i].a, (m.get(commits[i].a) || 0) + Math.max(1, f.add + f.del)); }
    }
    for (const p of now) revs.set(p, (revs.get(p) || 0) + 1);
    if (now.size < 2 || now.size > 30) continue;
    const ps = [...now].sort();
    for (let a = 0; a < ps.length; a++) for (let b = a + 1; b < ps.length; b++) { const k = ps[a] + "\n" + ps[b]; together.set(k, (together.get(k) || 0) + 1); }
  }
  for (const [p, r] of revs) Object.assign(nodes.get(fid(p)), { revs: r, churn: churn.get(p) || 0 });
  // "owners": true in the model: who changed each file in these commits, lines changed by author (names, no emails)
  for (const [p, m] of authors) nodes.get(fid(p)).auth = Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).slice(0, 8));
  const linked = new Set([...fileEdges.values()].flatMap((e) => [e.s + "\n" + e.t, e.t + "\n" + e.s]));
  const minTogether = Math.max(2, +(argVal("--coupling-min") || 3));
  coupling = [...together].map(([k, n]) => { const [a, b] = k.split("\n"); return { s: fid(a), t: fid(b), n, d: +(n / ((revs.get(a) + revs.get(b)) / 2)).toFixed(2) }; })
    .filter((c) => c.n >= minTogether && c.d >= 0.5 && !linked.has(c.s + "\n" + c.t))
    .sort((x, y) => y.n * y.d - x.n * x.d || (x.s + x.t < y.s + y.t ? -1 : 1)).slice(0, 60);
  // Claude turns, recorded by the plugin's hook: each is a pair of working-tree snapshots kept under refs/atlas/turns/.
  // The log lives inside .git (never committed), since it holds what the person asked.
  // Turned off ("turns": false in the model, or `git config atlas.turns false`): turns already recorded aren't shown.
  const turnsOff = model.turns === false || git(["config", "--type=bool", "atlas.turns"])?.toString().trim() === "false";
  const turns = [];
  const turnLog = path.resolve(repo, git(["rev-parse", "--git-path", "atlas/turns.jsonl"])?.toString().trim() || ".git/atlas/turns.jsonl");
  if (!turnsOff && fs.existsSync(turnLog)) {
    const sinceT = since ? Date.parse(since) : 0;
    const recs = fs.readFileSync(turnLog, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((r) => r && r.a && r.b && Date.parse(r.t) >= sinceT).slice(-(+(argVal("--turns") || 200)));
    for (const r of recs) {
      const ra = `refs/atlas/turns/${r.id}/a`, rb = `refs/atlas/turns/${r.id}/b`;
      const out_ = git(["diff", "--numstat", "--summary", "-M", ra, rb]); if (out_ == null) continue;
      const c = { h: "t-" + r.id, sh: r.id.slice(-6), a: r.agent || "Claude", d: r.t, s: r.prompt || "(no prompt)", sess: r.session, ra, rb, files: [], out: 0, edges: { add: [], del: [] } };
      Object.defineProperties(c, { base: { value: ra }, head: { value: rb }, turn: { value: true } });
      readChanges(c, out_.toString().split("\n"));
      if (c.files.length || c.out) turns.push(c);
    }
  }
  // --base REF: everything this branch changed since it left REF (the merge base), uncommitted work and new files
  // included, as one more change the page can show ("This branch" beside "Now"). For reviewing a branch or a PR.
  let branch = null;
  const baseRef = argVal("--base");
  if (baseRef) {
    const mb = git(["merge-base", baseRef, "HEAD"])?.toString().trim();
    if (!mb) console.error(`--base: can't find where this branch left "${baseRef}"`);
    else {
      const name = git(["rev-parse", "--abbrev-ref", "HEAD"])?.toString().trim() || "HEAD";
      const c = { h: "branch", sh: mb.slice(0, 7), a: "", d: new Date().toISOString(), s: `${name} since ${baseRef}`, br: { base: baseRef, mb, name }, files: [], out: 0, edges: { add: [], del: [] } };
      Object.defineProperties(c, { base: { value: mb }, head: { value: "WORKTREE" } });
      readChanges(c, (git(["diff", "--numstat", "--summary", "-M", mb])?.toString() || "").split("\n"));
      const fresh = (git(["ls-files", "--others", "--exclude-standard", "-z"])?.toString() || "").split("\0").filter((f) => f && placeOf(f));
      for (const f of fresh) c.files.push({ p: f, n: placeOf(f), add: (src.get(f) ?? (() => { try { return fs.readFileSync(path.join(repo, f), "utf8"); } catch { return ""; } })()).split("\n").length, del: 0, st: "A" });
      Object.defineProperty(c, "fresh", { value: new Set(fresh) });
      branch = c;
    }
  }
  const all = [...commits, ...turns, ...(branch ? [branch] : [])];
  // arrows before/after, for changed code files only, read in one batch through git cat-file
  const want = [];
  const blobs = new Map();
  for (const c of all) for (const f of c.files) if (langOf(f.p)) {
    if (c.head === "WORKTREE") { try { blobs.set(`WORKTREE:${f.p}`, fs.readFileSync(path.join(repo, f.p), "utf8")); } catch {} } else want.push(`${c.head}:${f.p}`);
    want.push(`${c.base}:${f.from || f.p}`);
  }
  if (want.length) {
    const buf = git(["cat-file", "--batch"], want.join("\n") + "\n");
    let i = 0, k = 0;
    while (buf && i < buf.length && k < want.length) {
      const nl = buf.indexOf(10, i), hdr = buf.slice(i, nl).toString();
      if (/ missing$/.test(hdr)) { i = nl + 1; k++; continue; }
      const size = +hdr.split(" ")[2];
      blobs.set(want[k], buf.slice(nl + 1, nl + 1 + size).toString()); i = nl + 1 + size + 1; k++;
    }
  }
  const nodeOfPath = (p) => placeOf(p);
  for (const c of all) for (const f of c.files) {
    if (!langOf(f.p)) continue;
    const imp = (t, p) => (t == null ? new Set() : new Set(scanImports(p, t).local.map(nodeOfPath).filter(Boolean)));
    const after = imp(blobs.get(`${c.head}:${f.p}`), f.p), before = imp(blobs.get(`${c.base}:${f.from || f.p}`), f.from || f.p);
    const me = f.n;
    for (const t of after) if (!before.has(t) && t !== me) c.edges.add.push([me, t]);
    for (const t of before) if (!after.has(t) && t !== me) c.edges.del.push([me, t]);
  }
  // diffs, one git show per commit, capped per file and overall; kept out of the page
  let total = 0; const CAP_FILE = 30000, CAP_ALL = +(argVal("--diff-cap") || 3e6);
  // The loop below finds files by their "diff --git a/… b/…" header, so the user's prefix and external-diff settings are overridden.
  const patch = ["--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-U3", "-M"];
  if (!args.includes("--no-diffs")) for (const c of [...(branch ? [branch] : []), ...[...turns].reverse(), ...[...commits].reverse()]) {
    if (total > CAP_ALL || !c.files.length) continue;
    let out_ = git(c.br ? ["diff", ...patch, c.base] : c.turn ? ["diff", ...patch, c.base, c.head] : ["show", "--format=", ...patch, "--diff-merges=first-parent", c.h]); if (!out_) continue;
    if (c.br) for (const f of c.fresh) { // new files git doesn't track yet, written as diffs by hand
      let t = ""; try { t = fs.readFileSync(path.join(repo, f), "utf8"); } catch { continue; }
      const ls = t.replace(/\n$/, "").split("\n");
      out_ = out_.toString() + `diff --git a/${f} b/${f}\nnew file\n--- /dev/null\n+++ b/${f}\n@@ -0,0 +1,${ls.length} @@\n` + ls.map((l) => "+" + l).join("\n") + "\n";
    }
    const onMap = new Set(c.files.map((f) => f.p)), per = {};
    for (const chunk of out_.toString().split(/^(?=diff --git )/m)) {
      const m = chunk.match(/^diff --git a\/(.+?) b\/(.+)$/m); if (!m || !onMap.has(m[2])) continue;
      const body = chunk.length > CAP_FILE ? chunk.slice(0, CAP_FILE) + "\n… (cut)" : chunk;
      per[m[2]] = body; total += body.length;
      const f = c.files.find((x) => x.p === m[2]), hl = body.match(/^@@ -\d+(?:,\d+)? \+(\d+)/m); if (f && hl) f.line = +hl[1];
    }
    diffs[c.h] = per;
  }
  // The diff card's editor link: "editorUrl" in the model, {path} = absolute file path, {line} = first changed line.
  // "" (or false) hides the button. The absolute repo path goes in the page only when the template uses it.
  // --share builds the copy that gets published: no editor link, so no local path in it.
  const editorUrl = args.includes("--share") || model.editorUrl === false ? "" : typeof model.editorUrl === "string" ? model.editorUrl : "vscode://file/{path}:{line}";
  history = { editorUrl, ...(editorUrl.includes("{path}") ? { repoPath: repo } : {}), diffs: Object.keys(diffs).length ? "diffs.json" : null, commits, turns, coupling, ...(branch ? { branch } : {}) };
}

// 6c. Source for "Ask Claude": a side file the page loads on the first question, then sends only the code under the
// box asked about (see ASK limits in viewer.html). Limits: files over FILE_KB go as outlines only; once the total
// passes --source-kb (default 3072), the least-connected files go as outlines only. Secret-looking values are masked
// here and in diffs. Off with --no-source or "source": false in the model.
const redact = makeRedactor();
const DECL = {
  js: /^\s*(export\s+(default\s+)?)?(async\s+)?(function\*?|class|interface|type|enum|const|let)\s+[\w$]+|^\s*export\s+\{|^\s*(public|private|protected|static|async|get|set)?\s*[\w$]+\s*\([^)]*\)\s*[:{]/,
  jvm: /^\s*(@\w+|((public|private|protected|internal|static|final|abstract|open|data|override|suspend)\s+)*(class|interface|enum|record|object|fun|val|var|void|[A-Z][\w<>,\[\] ?]*)\s+\w+\s*[({=:<]?)/,
  py: /^\s*(async\s+)?(def|class)\s+\w+|^[A-Z_][A-Z0-9_]*\s*=/,
  rs: /^\s*(pub(\([\w:\s]+\))?\s+)?((async|const|unsafe)\s+)*(fn|struct|enum|trait|impl|mod|type|static|const|macro_rules!)\b/,
  cpp: /^\s*(#\s*define\s+\w+|(template\s*<.*>\s*)?(class|struct|union|namespace|enum(\s+class)?|using)\s+\w+|[\w~][\w:*&<>, ]*\([^)]*\)\s*(const\s*)?[{;:])/,
  go: /^(func|type|var|const)\b/,
  php: /^\s*((abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+\w+|^\s*((public|protected|private|static|abstract|final)\s+)*function\s+&?\w+|^\s*namespace\s+[\w\\]+/,
  cs: /^\s*(((public|private|protected|internal|static|sealed|abstract|partial|readonly|file|ref|unsafe)\s+)*(class|interface|struct|record|enum|delegate|namespace)\s+\w|((public|private|protected|internal|static|sealed|abstract|override|virtual|async|new|extern|unsafe|partial)\s+)+[\w<>\[\],.?() ]+\s+\w+\s*(<[^>]*>)?\s*\()/,
  swift: new RegExp(String.raw`^\s*(@\w+(\([^)]*\))?\s+)*${SW_MODS}(class|struct|enum|protocol|actor|extension|typealias|func|init|deinit|subscript|macro)\b`),
  ex: /^\s*(defmodule|defprotocol|defimpl|defp?|defmacrop?|defguardp?|defdelegate|defstruct|defexception|schema|embedded_schema|attr|slot|use|@callback)\b/,
};
function outline(f, text) {
  const re = DECL[langOf(f)] || DECL.js;
  return text.split("\n").filter((l) => re.test(l) && l.trim().length > 2).slice(0, 40).map((l) => l.replace(/\s+$/, "").slice(0, 160)).join("\n");
}
let source = null;
if (!args.includes("--no-source") && model.source !== false) {
  const FILE_KB = 100, TOTAL = (+(argVal("--source-kb")) || 3072) * 1024;
  const deg = new Map();
  for (const e of fileEdges.values()) for (const x of [e.s, e.t]) if (x.startsWith("f:")) deg.set(x.slice(2), (deg.get(x.slice(2)) || 0) + e.w);
  const placed = [...owner.keys()].sort((a, b) => (deg.get(b) || 0) - (deg.get(a) || 0) || src.get(a).length - src.get(b).length);
  let total = 0, full = 0, outl = 0;
  source = {};
  for (const f of placed) {
    const t = redact(src.get(f));
    if (t.length <= FILE_KB * 1024 && total + t.length <= TOTAL) { source[f] = { t }; total += t.length; full++; }
    else { source[f] = { o: outline(f, t) }; total += source[f].o.length; outl++; }
  }
  source = { files: source, full, outl, kb: Math.round(total / 1024) };
}

// 6d. Flows (/flow): pages that follow one path through the code. Each box a flow's code passes through gets the flow,
// so the page can link to it, and a flow whose functions changed since it was built is marked out of date.
let flows = [];
try { flows = flowStatus(repo).filter((f) => !f.error); } catch (e) { warnings.push(`flows: ${e.message}`); }
flows.forEach((f, i) => {
  for (const p of f.files) {
    let id = owner.has(p) ? fid(p) : null;
    while (id && nodes.has(id) && id !== model.root.id) { const n = nodes.get(id); (n.flows ||= []).includes(i) || n.flows.push(i); id = n.parent; }
  }
});
for (const f of flows) if (f.stale.length) warnings.push(`flow "${f.id}" is out of date: ${f.stale.length} function${f.stale.length > 1 ? "s" : ""} changed (run /flow ${f.id})`);

// 6e. Rules and cycles. "rules" in the model says which way code may depend, by box id (any level):
//   { "from": "web", "to": "db", "why": "the UI goes through the API" }     web must not reach db
//   { "from": "domain", "only": ["shared"], "why": "the core stays pure" }  domain may reach only itself and shared
// An "only" rule checks arrows to code, not to tables or outside services. Every arrow that breaks a rule is a
// violation; --check makes the build exit 1 when there are any. Cycles between groups (strongly connected groups,
// file arrows rolled up) are listed too; the page finds cycles among whatever boxes are open.
const under = (id, box) => { for (let n = nodes.get(id); n; n = nodes.get(n.parent)) if (n.id === box) return true; return false; };
const rules = [];
for (const [i, r] of (Array.isArray(model.rules) ? model.rules : []).entries()) {
  const ids = [r.from, ...(r.only ? [].concat(r.only) : [r.to])];
  const bad = ids.filter((x) => typeof x !== "string" || !nodes.has(x));
  if (!r.from || (!r.to && !r.only)) { warnings.push(`rule ${i + 1} needs "from" and "to" or "only"`); continue; }
  if (bad.length) { warnings.push(`rule ${i + 1} names unknown box${bad.length > 1 ? "es" : ""} ${bad.map((x) => `"${x}"`).join(", ")}`); continue; }
  rules.push({ from: r.from, ...(r.only ? { only: [].concat(r.only) } : { to: r.to }), why: r.why || "" });
}
const violations = [];
for (const e of fileEdges.values()) rules.forEach((r, i) => {
  if (!under(e.s, r.from)) return;
  const breaks = r.to ? under(e.t, r.to) && !under(e.t, r.from)
    : nodes.get(e.t).kind === "file" && !under(e.t, r.from) && !r.only.some((b) => under(e.t, b));
  if (breaks) violations.push({ s: e.s, t: e.t, r: i });
});
const groupOf = (id) => nodes.get(id).parent;
const gEdges = new Map();
for (const e of fileEdges.values()) {
  if (!e.s.startsWith("f:") || !e.t.startsWith("f:")) continue;
  const a = groupOf(e.s), b = groupOf(e.t); if (a === b) continue;
  (gEdges.get(a) || gEdges.set(a, new Map()).get(a)).set(b, (gEdges.get(a)?.get(b) || []).concat([[e.s, e.t]]));
}
const cycles = []; // Tarjan's strongly connected components over groups
{
  let idx = 0; const index = new Map(), low = new Map(), stack = [], on = new Set();
  const visit = (v) => {
    index.set(v, idx); low.set(v, idx++); stack.push(v); on.add(v);
    for (const w of (gEdges.get(v) || new Map()).keys()) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) !== index.get(v)) return;
    const comp = []; let w; do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
    if (comp.length > 1) cycles.push(comp.sort());
  };
  for (const v of [...gEdges.keys()].sort()) if (!index.has(v)) visit(v);
}

// 6f. Orphans: code files nothing on the map imports or links to. Only for languages whose imports name files
// (JS/TS, Python, Rust); Go packages, JVM classes, C sources and the like are reached in ways the scan can't see.
// Entry points are never orphans: tests, config, scripts, framework routes, main/cli/server files, executables,
// files a manifest, workflow or HTML page names by path, and whatever the model's "entries" globs match.
const ORPHAN_LANGS = new Set(["js", "py", "rs"]);
const ENTRY_PATH = new RegExp([
  /(^|\/)(tests?|__tests__|__mocks__|specs?|e2e|cypress|playwright|fixtures?|testdata|benches|examples?|demos?|samples?|scripts?|bin|tools|migrations|seeds?|stories|\.storybook|docs?)\//.source,
  /\.(test|spec|stories|story|e2e|bench|config|conf|setup)\.[^/]+$/.source,
  /(^|\/)(test_[^/]*|[^/]*_test|conftest|setup|manage|wsgi|asgi|settings|urls|admin|apps|__init__|__main__|main|cli|server|app|index|worker|build|middleware|instrumentation)\.[^/.]+$/.source,
  /(^|\/)(pages|routes|app|api|commands|management)\/|(^|\/)src\/lib\.rs$/.source,
  /(^|\/)(vite|webpack|rollup|eslint|prettier|babel|jest|vitest|tailwind|postcss|next|nuxt|svelte|astro|playwright|tsup)\.[^/]*$/.source,
].join("|"));
const ENTRY_TEXT = /^#!|if __name__ == ["']__main__["']|^\s*fn main\s*\(/m;
const entryGlobs = (Array.isArray(model.entries) ? model.entries : []).filter((g) => typeof g === "string").map(globRe);
const mentions = repoFiles.filter((f) => /(^|\/)(package\.json|[^/]*\.html?|[^/]*\.ya?ml|[^/]*\.toml|[^/]*\.json|Dockerfile|Procfile|Makefile)$/.test(f) && !/(^|\/)(package-lock|[^/]*\.lock)\b/.test(f))
  .map((f) => { try { const st = fs.statSync(path.join(repo, f)); return st.size < 300_000 ? [path.posix.dirname(f), fs.readFileSync(path.join(repo, f), "utf8")] : null; } catch { return null; } })
  .filter(Boolean);
const named = (f) => mentions.some(([d, text]) => { const rel = d === "." ? f : f.startsWith(d + "/") ? f.slice(d.length + 1) : null; return rel && text.includes(rel); });
const usedBy = new Set();
for (const e of fileEdges.values()) if (e.s !== e.t) usedBy.add(e.t);
for (const t of tables.values()) if (t.file) usedBy.add(fid(t.file)); // a schema file is read by the ORM, and imports of it point at its tables
const orphans = files.filter((f) => ORPHAN_LANGS.has(langOf(f)) && owner.has(f) && !usedBy.has(fid(f))
  && !ENTRY_PATH.test(f) && !ENTRY_TEXT.test(src.get(f) || "") && !entryGlobs.some((re) => re.test(f)) && !named(f));
for (const f of orphans) nodes.get(fid(f)).orphan = true;

// 6g. Owners, only with "owners": true in the model (names reach the page, and a published page shares them).
// CODEOWNERS (root, .github/ or docs/; the last matching line wins, as on GitHub) puts declared owners on each file;
// the history above adds who changed it (see "auth"). The page's tooltip shows both, and Metrics gains "People".
const codeowners = [];
if (model.owners === true) {
  const co = ["CODEOWNERS", ".github/CODEOWNERS", "docs/CODEOWNERS"].find((f) => fs.existsSync(path.join(repo, f)));
  const coRe = (pat) => {
    const anchored = pat.startsWith("/") || pat.replace(/\/$/, "").includes("/");
    let p = pat.replace(/^\//, ""); const dir = p.endsWith("/"); if (dir) p = p.slice(0, -1);
    const body = p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*\/?/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]").replace(/\u0000/g, ".*");
    return new RegExp((anchored ? "^" : "(^|/)") + body + (dir ? "/" : "(/|$)"));
  };
  if (co) for (const line of fs.readFileSync(path.join(repo, co), "utf8").split("\n")) {
    const t = line.replace(/(^|\s)#.*$/, "").trim(); if (!t) continue;
    const [pat, ...who] = t.split(/\s+/); codeowners.push({ re: coRe(pat), who });
  }
  for (const f of owner.keys()) {
    let who = null; for (const r of codeowners) if (r.re.test(f)) who = r.who;
    if (who?.length) nodes.get(fid(f)).owners = who;
  }
}

// 7. The page, and an index of file -> group for tools that map changes onto the map.
const data = {
  name: model.name, theme: model.theme, generated: new Date().toISOString().slice(0, 10),
  root: model.root.id, open: model.open || [], history, source: source ? "source.json" : null,
  // the published atlas links to each flow's artifact; the local page to the flow's local page, which works offline
  flows: flows.map((f) => ({ id: f.id, title: f.title, built: f.built, stale: f.stale.length,
    url: args.includes("--share") ? f.artifact : f.built ? path.relative(path.dirname(out), path.join(repo, ".atlas", "flows", f.id, "index.html")).split(path.sep).join("/") : f.artifact })),
  rules, violations,
  nodes: [...nodes.values()],
  edges: [...fileEdges.values()].map((e) => ({ s: e.s, t: e.t, w: e.w, l: [...e.labels] })),
};
const tpl = refinedTemplate(path.join(here, "viewer.html")); // atlas_refined: see refined/refine.mjs
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, tpl.replace("/*__TITLE__*/", () => `${model.name} atlas`).replace("/*__DATA__*/null", () => JSON.stringify(data).replace(/</g, "\\u003c")));
// Opt this clone in to the turn hook. The marker lives in .git, which a clone never copies, so a repo that ships its
// own .atlas/model.json isn't recorded or rebuilt until someone here builds it on purpose. The hook's rebuilds set
// ATLAS_HOOK and don't count.
if (!process.env.ATLAS_HOOK) {
  const mark = git(["rev-parse", "--git-path", "atlas/enabled"])?.toString().trim();
  if (mark) try { const f = path.resolve(repo, mark); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, path.resolve(modelPath) + "\n"); } catch {}
}
if (history?.diffs) fs.writeFileSync(path.join(path.dirname(out), "diffs.json"), JSON.stringify(diffs, (k, v) => (typeof v === "string" ? redact(v) : v)));
if (source) fs.writeFileSync(path.join(path.dirname(out), "source.json"), JSON.stringify(source.files));
else fs.rmSync(path.join(path.dirname(out), "source.json"), { force: true });
fs.writeFileSync(path.join(path.dirname(out), "index.json"), JSON.stringify(Object.fromEntries([...owner].sort()), null, 0));
const bare = [...owner.keys()].filter((f) => !nodes.get(fid(f)).summary);
const langs = {};
for (const f of files) {
  const lang = langOf(f) || "other";
  langs[lang] = (langs[lang] || 0) + 1;
}
console.log(`${files.length} files (${tables.size ? tables.size + " tables, " : ""}${Object.entries(langs).map(([k, v]) => `${v} ${k}`).join(", ")}), ${owner.size} placed, ${unowned.length} unplaced, ${data.edges.length} edges -> ${out}`);
if (unowned.length) console.log("unplaced:\n  " + unowned.join("\n  "));
if (bare.length) console.log(`no summary (add to "notes"): ${bare.length}\n  ` + bare.join("\n  "));
if (warnings.length) console.log("warnings:\n  " + warnings.join("\n  "));
if (history) { const ch = history.commits; console.log(`history: ${ch.length} commits${ch.length ? ` (${ch[0].d.slice(0, 10)} → ${ch[ch.length - 1].d.slice(0, 10)})` : ""}, ${ch.reduce((a, c) => a + c.files.length, 0)} file changes on the map, ${ch.reduce((a, c) => a + c.edges.add.length + c.edges.del.length, 0)} arrow changes, ${history.turns.length} agent turns, diffs ${history.diffs ? Math.round(fs.statSync(path.join(path.dirname(out), "diffs.json")).size / 1024) + " KB" : "off"}`); }
if (history) {
  // the busiest code by commits × size, and files that change together with no import between them
  const pathOf = (id) => id.slice(2), hot = [...nodes.values()].filter((n) => n.revs).sort((a, b) => b.revs * Math.max(1, b.lines || 0) - a.revs * Math.max(1, a.lines || 0)).slice(0, 5);
  if (hot.length) console.log("hotspots (commits × lines):\n  " + hot.map((n) => `${n.path}  ${n.revs} commit${n.revs === 1 ? "" : "s"}, ${n.lines || 0} lines`).join("\n  "));
  if (coupling.length) console.log(`change together, no import (${coupling.length}):\n  ` + coupling.slice(0, 8).map((c) => `${pathOf(c.s)} <-> ${pathOf(c.t)}  ${c.n} commits, ${Math.round(c.d * 100)}%`).join("\n  "));
}
if (cycles.length) {
  const nm = (id) => nodes.get(id).name, pathOf = (id) => id.slice(2);
  console.log(`cycles between groups (${cycles.length}):\n  ` + cycles.map((c) => {
    const inC = new Set(c), ex = c.flatMap((a) => [...(gEdges.get(a) || new Map())].filter(([b]) => inC.has(b)).map(([b, es]) => `${pathOf(es[0][0])} -> ${pathOf(es[0][1])}`));
    return `${c.map(nm).join(" <-> ")}\n    ${ex.slice(0, 4).join("\n    ")}`;
  }).join("\n  "));
}
if (rules.length) console.log(violations.length ? `rule violations (${violations.length}):\n  ` + violations.slice(0, 20).map((v) => {
  const r = rules[v.r], name = (id) => (id.startsWith("f:") ? id.slice(2) : nodes.get(id).name);
  return `${name(v.s)} -> ${name(v.t)}  (${r.to ? `${r.from} must not use ${r.to}` : `${r.from} may only use ${r.only.join(", ")}`}${r.why ? ": " + r.why : ""})`;
}).join("\n  ") + (violations.length > 20 ? `\n  …and ${violations.length - 20} more` : "") : `rules: ${rules.length}, no violations`);
if (history?.branch) {
  const b = history.branch, k = (e) => e[0] + ">" + e[1], added = new Set(b.edges.add.map(k));
  const newBad = violations.filter((v) => added.has(v.s + ">" + v.t)); // rule breaks this branch brings in
  console.log(`branch ${b.br.name} since ${b.br.base} (from ${b.sh}): ${b.files.length} files on the map, +${b.files.reduce((a, f) => a + f.add, 0)} −${b.files.reduce((a, f) => a + f.del, 0)}${b.out ? `, ${b.out} outside it` : ""}`
    + (b.edges.add.length ? `\n  new arrows: ` + b.edges.add.slice(0, 10).map(([s0, t0]) => `${nodes.get(s0)?.path || s0} -> ${nodes.get(t0)?.path || nodes.get(t0)?.name || t0}`).join("\n              ") : "")
    + (b.edges.del.length ? `\n  arrows gone: ${b.edges.del.length}` : "")
    + (newBad.length ? `\n  breaks a rule (${newBad.length}): ` + newBad.slice(0, 10).map((v) => `${v.s.slice(2)} -> ${v.t.replace(/^\w:/, "")}`).join(", ") : ""));
}
{ // most used: the files the most other files import, the ones a change reaches furthest from
  const fin = new Map();
  for (const e of fileEdges.values()) if (e.s !== e.t && e.s.startsWith("f:") && e.t.startsWith("f:")) (fin.get(e.t) || fin.set(e.t, new Set()).get(e.t)).add(e.s);
  const top = [...fin].filter(([, v]) => v.size >= 3).sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1)).slice(0, 5);
  if (top.length) console.log("most used (files that import it):\n  " + top.map(([t, v]) => `${t.slice(2)}  ${v.size}`).join("\n  "));
}
if (model.owners === true) {
  const fs_ = [...owner.keys()].map((f) => nodes.get(fid(f)));
  const declared = fs_.filter((n) => n.owners).length;
  const solo = fs_.filter((n) => n.auth && (n.lines || 0) >= 50).map((n) => { const v = Object.values(n.auth), all = v.reduce((a, b) => a + b, 0); return { n, who: Object.keys(n.auth)[0], share: v[0] / all, people: v.length }; })
    .filter((x) => x.people === 1 || x.share >= 0.9).sort((a, b) => (b.n.lines || 0) - (a.n.lines || 0)).slice(0, 5);
  console.log(`owners: ${codeowners.length ? `CODEOWNERS covers ${declared} of ${fs_.length} files` : "no CODEOWNERS"}${history ? "" : " (no history: who changed what is off)"}`
    + (solo.length ? "\n  one person made (nearly) every change to:\n    " + solo.map((x) => `${x.n.path}  ${x.who} ${Math.round(x.share * 100)}%, ${x.n.lines} lines`).join("\n    ") : ""));
}
if (orphans.length) console.log(`not imported by anything (${orphans.length}; if one is an entry point, add a glob to "entries"):\n  ` + orphans.slice(0, 20).join("\n  ") + (orphans.length > 20 ? `\n  …and ${orphans.length - 20} more` : ""));
if (args.includes("--check") && violations.length) process.exitCode = 1;
// --mermaid FILE: the map down to groups as a Mermaid flowchart, for a README or docs kept up to date in CI.
// Containers become subgraphs, groups and outside services become nodes, file arrows roll up to them; within a box,
// connections under 15% of its strongest are left out, as on the page. Rule breaks are red, cycles amber.
if (argVal("--mermaid")) {
  const kidsOf = new Map();
  for (const n of nodes.values()) if (n.parent && n.kind !== "file" && n.kind !== "table") (kidsOf.get(n.parent) || kidsOf.set(n.parent, []).get(n.parent)).push(n.id);
  const leafKinds = new Set(["group", "datastore", "external", "actor"]);
  const isLeaf = (id) => leafKinds.has(nodes.get(id).kind) || !(kidsOf.get(id) || []).length;
  const leafOf = (id) => { const c = []; for (let n = nodes.get(id); n; n = nodes.get(n.parent)) c.unshift(n.id); return c.find((x) => x !== model.root.id && isLeaf(x)) || null; };
  const ids = new Map(), mid = (id) => ids.get(id) || ids.set(id, "n" + ids.size).get(id);
  const q = (t) => '"' + String(t).replace(/"/g, "#quot;") + '"';
  const lines = ["flowchart LR"];
  (function walk(id, ind) {
    for (const c of kidsOf.get(id) || []) {
      const n = nodes.get(c);
      if (!isLeaf(c)) { lines.push(`${ind}subgraph ${mid(c)}[${q(n.name)}]`); walk(c, ind + "  "); lines.push(`${ind}end`); }
      else lines.push(`${ind}${mid(c)}${n.kind === "actor" ? `([${q(n.name)}])` : n.kind === "datastore" ? `[(${q(n.name)})]` : `[${q(n.name)}]`}`);
    }
  })(model.root.id, "  ");
  const badPair = new Set(violations.map((v) => leafOf(v.s) + ">" + leafOf(v.t)));
  const inCycle = new Map(cycles.flatMap((c, i) => c.map((g) => [leafOf(g), i])));
  const agg = new Map();
  for (const e of fileEdges.values()) {
    const a = leafOf(e.s), b = leafOf(e.t); if (!a || !b || a === b) continue;
    const v = agg.get(a + ">" + b) || agg.set(a + ">" + b, { a, b, w: 0, l: new Set() }).get(a + ">" + b); v.w += e.w; e.labels.forEach((x) => v.l.add(x));
  }
  const top = new Map();
  for (const v of agg.values()) { const p = nodes.get(v.a).parent; top.set(p, Math.max(top.get(p) || 0, v.w)); }
  const red = [], amber = []; let i = 0;
  for (const v of [...agg.values()].sort((x, y) => (x.a + x.b < y.a + y.b ? -1 : 1))) {
    const bad = badPair.has(v.a + ">" + v.b), cyc = inCycle.has(v.a) && inCycle.get(v.a) === inCycle.get(v.b);
    if (!bad && !cyc && v.w < (top.get(nodes.get(v.a).parent) || 0) * 0.15) continue;
    const lab = [...v.l].slice(0, 2).join(" · ");
    lines.push(`  ${mid(v.a)} -->${lab ? `|${q(lab)}|` : ""} ${mid(v.b)}`);
    if (bad) red.push(i); else if (cyc) amber.push(i); i++;
  }
  if (red.length) lines.push(`  linkStyle ${red.join(",")} stroke:#d4475c,stroke-width:2px`);
  if (amber.length) lines.push(`  linkStyle ${amber.join(",")} stroke:#d98a00,stroke-width:2px`);
  const mm = path.resolve(argVal("--mermaid"));
  fs.mkdirSync(path.dirname(mm), { recursive: true }); fs.writeFileSync(mm, lines.join("\n") + "\n");
  console.log(`mermaid: ${ids.size} boxes, ${i} arrows -> ${mm}`);
}
console.log(source ? `source for Ask: ${source.full} files in full, ${source.outl} as outlines, ${source.kb} KB${redact.count ? `, ${redact.count} secret-looking values masked` : ""}` : "source for Ask: off");
if (args.includes("--summary")) {
  // connections between groups (files rolled up), strongest first: the check that the grouping tells a true story
  const g = (id) => { let n = nodes.get(id); while (n.kind === "file") n = nodes.get(n.parent); return n.id; };
  const agg = new Map();
  for (const e of fileEdges.values()) { const a = g(e.s), b = g(e.t); if (a !== b) agg.set(a + " -> " + b, (agg.get(a + " -> " + b) || 0) + e.w); }
  console.log("connections:\n  " + [...agg].sort((x, y) => y[1] - x[1]).slice(0, 40).map(([k, w]) => `${k}  ${w}`).join("\n  "));
}
