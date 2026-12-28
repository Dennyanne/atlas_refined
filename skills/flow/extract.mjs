// Pulls one function (with the doc comment and annotations above it) out of a source file, for the flow page's
// box panel, and fingerprints it so a later atlas build can tell when the code under a flow has changed.
//
// A code ref is "path", "path#name", "path#name:2" (the 2nd declaration of that name), "path#Class.name"
// (only inside that class, struct or impl) or "path#L10-40" (a line range).
// Brace languages (Java, Kotlin, Groovy, Scala, C#, C/C++, JS/TS, Go, Rust, Swift, PHP) are matched by braces,
// skipping strings and comments; Python and Ruby-less indentation languages by indentation.
// "path#Type.name" looks in the type's first block in code, not a comment or a string that names it (with none, the
// first line that names it); for a Swift or Rust type, in every block in order (extensions, impl blocks), and ":2"
// counts across them. "path#Outer.Type.name" is that Outer's Type (in Swift, also `extension Outer.Type`). A block that
// opens and closes on its line is read from its {.
// Swift: protocols, actors and extensions are types (`extension Outer.Type` is Type's), attributes and modifiers may
// come first on the line, a computed property is a declaration (a parameter, `name: (…)`, is none), and a line that
// opens no body and isn't continued (a protocol requirement) is the whole of it. "path#Type" is the type's declaration
// even when an extension of it comes first.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const MAX_LINES = 400;
const INDENT_LANGS = new Set([".py", ".pyi"]);
const CONTROL = /^\s*(return|if|else|for|foreach|while|do|switch|case|catch|new|throw|await|yield|elif|with|assert|del|print|echo|defer|go)\b/;

export function parseRef(ref) {
  const i = ref.indexOf("#");
  if (i < 0) return { file: ref };
  const file = ref.slice(0, i), sym = ref.slice(i + 1);
  const range = sym.match(/^L(\d+)(?:-L?(\d+))?$/);
  if (range) return { file, from: +range[1], to: +(range[2] || range[1]) };
  const m = sym.match(/^(.+?)(?::(\d+))?$/);
  const parts = m[1].split(".");
  return { file, name: parts.pop(), owner: parts.join(".") || null, nth: +(m[2] || 1) };
}

// index of the bracket matching the one at `open`, skipping strings and comments
export function matchBrace(t, open, py = false) {
  const o = t[open], c = { "{": "}", "(": ")", "[": "]" }[o];
  let d = 0;
  for (let i = open; i < t.length; i++) {
    const ch = t[i], n = t[i + 1];
    if (!py && ch === "/" && n === "/") { i = t.indexOf("\n", i); if (i < 0) return -1; continue; }
    if (!py && ch === "/" && n === "*") { i = t.indexOf("*/", i + 2); if (i < 0) return -1; i++; continue; }
    if (py && ch === "#") { i = t.indexOf("\n", i); if (i < 0) return -1; continue; }
    if ((ch === '"' || ch === "'") && t.startsWith(ch.repeat(3), i)) { const e = t.indexOf(ch.repeat(3), i + 3); if (e < 0) return -1; i = e + 2; continue; }
    if (ch === '"' || ch === "'" || ch === "`") {
      if (ch === "'" && !py && /\w/.test(t[i - 1] || "") ) continue; // Rust lifetimes and the like
      for (i++; i < t.length && t[i] !== ch && (ch === "`" || t[i] !== "\n"); i++) if (t[i] === "\\") i++; // template literals may span lines
      continue;
    }
    if (ch === o) d++;
    else if (ch === c && --d === 0) return i;
  }
  return -1;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A line with its strings and its // comment blanked, keeping its length (Swift: `var x: [Int] // filled by load() {`)
const swCode = (l) => l.replace(/"(?:\\.|[^"\\\n])*"/g, (q) => '"' + " ".repeat(q.length - 2) + '"').replace(/\/\/[^\n]*$/, (c) => " ".repeat(c.length));
// Which characters are comments or strings, read as matchBrace reads them
function notCode(t, py) {
  const m = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) {
    const ch = t[i], n = t[i + 1];
    let end;
    if (!py && ch === "/" && n === "/") end = t.indexOf("\n", i);
    else if (!py && ch === "/" && n === "*") { end = t.indexOf("*/", i + 2); if (end > -1) end += 2; }
    else if (py && ch === "#") end = t.indexOf("\n", i);
    else if ((ch === '"' || ch === "'") && t.startsWith(ch.repeat(3), i)) { end = t.indexOf(ch.repeat(3), i + 3); if (end > -1) end += 3; }
    else if ((ch === '"' || ch === "'" || ch === "`") && !(ch === "'" && !py && /\w/.test(t[i - 1] || ""))) {
      let j = i + 1;
      for (; j < t.length && t[j] !== ch && (ch === "`" || t[j] !== "\n"); j++) if (t[j] === "\\") j++;
      end = j + 1;
    } else continue;
    if (end < 0 || end > t.length) end = t.length;
    m.fill(1, i, end);
    i = end - 1;
  }
  return m;
}

// A type's declaration line: modifiers, then the keyword. Swift adds attributes on the same line (`@MainActor final class`),
// its own modifiers, and protocols, actors and extensions.
const TYPE_MODS = "abstract|final|sealed|data|public|private|internal|open", TYPE_KEYWORDS = "class|interface|struct|enum|record|object|trait|impl|type";
const SW_ATTRS = String.raw`(@[\w.]+(\([^)]*\))?\s+)*`, SW_TYPE_MODS = "fileprivate|package|nonisolated|indirect|distributed", SW_TYPE_KEYWORDS = "protocol|actor|extension";
const typeLine = (N, sw) => new RegExp(`^\\s*${sw ? SW_ATTRS : ""}(export\\s+)?(default\\s+)?((${TYPE_MODS}${sw ? "|" + SW_TYPE_MODS : ""})\\s+)*(${TYPE_KEYWORDS}${sw ? "|" + SW_TYPE_KEYWORDS : ""})\\s+${N}\\b`);
// A Swift computed property: `var total: Int {`, after attributes and modifiers (and not a `{` in a trailing comment)
const swProperty = (N) => new RegExp(`^\\s*${SW_ATTRS}((public|internal|fileprivate|private|open|package|static|class|final|override|lazy|nonisolated)(\\([^)]*\\))?\\s+)*(var|let)\\s+${N}\\s*:[^={]*\\{`);

function declLine(line, name, py, sw = false, rs = false) {
  const N = esc(name);
  if (py) return new RegExp(`^\\s*(async\\s+)?(def|class)\\s+${N}\\b`).test(line);
  if (CONTROL.test(line) || /^\s*(\*|\/\*|\/\/|#(?!\[))/.test(line)) return false; // control flow, or a comment
  if (sw) line = swCode(line); // not a name in a string or a trailing comment (`var cache: [Int] // filled by load() {`)
  if (typeLine(N, sw).test(line)) return true;
  if (sw && swProperty(N).test(line)) return true;
  if (new RegExp(`^\\s*func\\s+(\\([^)]*\\)\\s*)?${N}\\s*[\\[(]`).test(line)) return true; // Go
  if (new RegExp(`\\b(fn|fun|def|function\\*?|sub)\\s+(<[^>]*>\\s*)?(\\w+\\.)?${N}\\s*[<(]`).test(line)) return true; // Rust, Kotlin, Groovy, JS
  if (new RegExp(`\\b(const|let|var|val)\\s+${N}\\s*(:[^=]+)?=\\s*(async\\s*)?(function\\b|\\(|[\\w$]+\\s*=>|<)`).test(line)) return true; // arrow functions
  if (valueDecl(line, name)) return true; // a constant or value: "const loans = pgTable(…)", "val MAX = 5"
  // JS class fields and object literals; in Swift, `name = (…)` is an assignment and `name: (…)` a parameter or a label
  if (!sw && new RegExp(`^\\s*(readonly\\s+|static\\s+|public\\s+|private\\s+|protected\\s+)*${N}\\s*(:[^=]+)?=\\s*(async\\s*)?(\\(|function\\b|[\\w$]+\\s*=>)`).test(line)) return true; // class field arrows
  if (!sw && new RegExp(`^\\s*${N}\\s*:\\s*(async\\s*)?(function\\b|\\()`).test(line)) return true; // object literal
  // a method or C-style function: "<modifiers/type> name(" with nothing call-like before it
  const m = line.match(new RegExp(`^(.*?)(?<![\\w$.])${N}\\s*(<[^()]*>)?\\s*\\(`));
  if (!m) return false;
  const before = m[1];
  if (rs && /::\s*$/.test(before)) return false; // Rust: "Type::new()" ending a body is a call (C++ "void Foo::bar(" is a definition)
  if (/[=.;,(!&|?+\-]\s*$|->\s*$|\bnew\s+$|\breturn\b|=>/.test(before)) return false;
  if (!before.trim() && /^\s*[a-z_$][\w$]*\s*\(/.test(line) && !/\)\s*(\{|:|throws\b)/.test(line) && !/\(\s*$|,\s*$/.test(line)) return false; // "name(…);" at the start of a line is a call
  // what follows the parameter list tells a call ("x(…);", "x(…))", "x(…).y") from a declaration ("x(…) {", ": T", "throws")
  const open = m.index + m[0].length - 1;
  let d = 0, k = open;
  for (; k < line.length; k++) { if (line[k] === "(") d++; else if (line[k] === ")" && --d === 0) break; }
  if (k < line.length && /^\s*[;,).\]+]/.test(line.slice(k + 1))) return false;
  return true;
}

function dedent(lines) {
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
  return lines.map((l) => l.slice(Number.isFinite(ind) ? ind : 0).replace(/\s+$/, ""));
}

// A Swift line of attributes only: `@MainActor`, `@available(iOS 15, *)`, `@Builder<State>`, `@objc(Name) // why`; not
// `@State var n = 0`
function swAttributes(line) {
  let i = line.search(/\S/);
  if (line[i] !== "@") return false;
  while (line[i] === "@") {
    const m = line.slice(i).match(/^@[\w.]+/);
    if (!m) return false;
    i += m[0].length;
    for (const [open, close] of [["<", ">"], ["(", ")"]]) if (line[i] === open) { // generic arguments, then arguments
      for (let d = 0; i < line.length; i++) { // past strings; a ( left open runs on to the next line
        if (line[i] === '"') { for (i++; i < line.length && line[i] !== '"'; i++) if (line[i] === "\\") i++; if (i >= line.length) return false; }
        else if (line[i] === open) d++;
        else if (line[i] === close && --d === 0) { i++; break; }
      }
    }
    for (;;) { // spaces, and a /* note */
      while (line[i] === " " || line[i] === "\t") i++;
      if (!line.startsWith("/*", i)) break;
      const e = line.indexOf("*/", i + 2);
      if (e < 0) return false;
      i = e + 2;
    }
  }
  return i >= line.length || line[i] === "\r" || line.startsWith("//", i);
}

function withDocs(lines, start, py, sw = false) {
  let s = start;
  const doc = py ? /^\s*(@|#)/ : sw ? /^\s*(\*|\/\*\*?|\*\/|\/\/)/ : /^\s*(\*|\/\*\*?|\*\/|\/\/|@|#\[|\[[A-Z])/;
  while (s > 0 && (doc.test(lines[s - 1]) || (sw && swAttributes(lines[s - 1]))) && lines[s - 1].trim()) s--;
  return s;
}

// "const X = …" / "val X: T = …" / "static X = …" that isn't a function: its body runs to the end of the statement.
const valueDecl = (line, name) => new RegExp(`^\\s*(export\\s+)?(pub\\s+)?(static\\s+)?(const|let|var|val)\\s+(mut\\s+)?${esc(name)}\\s*(:[^=]+)?=(?!=|>)`).test(line);
function statementEnd(t, lines, offsets, i, name) {
  let q = offsets[i] + lines[i].search(new RegExp(`(?<![\\w$])${esc(name)}(?![\\w$])`));
  q = t.indexOf("=", q) + 1;
  let d = 0;
  for (; q < t.length; q++) {
    const c = t[q];
    if (c === '"' || c === "'" || c === "`") { for (q++; q < t.length && t[q] !== c && (c === "`" || t[q] !== "\n"); q++) if (t[q] === "\\") q++; continue; }
    if (c === "/" && t[q + 1] === "/") { q = t.indexOf("\n", q) - 1; if (q < 0) break; continue; }
    if ("([{".includes(c)) d++;
    else if (")]}".includes(c)) { if (--d < 0) break; }
    else if (c === ";" && d === 0) return [i, lineAt(offsets, q)];
    else if (c === "\n" && d === 0 && !/[=(,+\-?:&|.]\s*$/.test(t.slice(offsets[lineAt(offsets, q)], q)) && !/^\s*[.?:]/.test(t.slice(q + 1, q + 80))) return [i, lineAt(offsets, q - 1)];
  }
  return [i, lineAt(offsets, Math.max(offsets[i], q - 1))];
}

// [startIdx, endIdx] (0-based, inclusive) of the body that starts on line `i`
function bodyOf(t, lines, offsets, i, name, py, sw = false) {
  if (!py && valueDecl(lines[i], name) && !/=\s*(async\s*)?(function\b|\([^)]*\)\s*(:[^=]+)?=>|[\w$]+\s*=>)/.test(lines[i])) return statementEnd(t, lines, offsets, i, name);
  if (py) {
    const ind = lines[i].match(/^\s*/)[0].length;
    let open = 0, j = i;
    // the signature may span lines: follow brackets to the colon
    for (; j < lines.length; j++) { for (const ch of lines[j]) { if ("([{".includes(ch)) open++; else if (")]}".includes(ch)) open--; } if (open <= 0 && /:\s*(#.*)?$/.test(lines[j])) break; }
    let end = j;
    for (let k = j + 1; k < lines.length; k++) {
      if (!lines[k].trim()) continue;
      if (lines[k].match(/^\s*/)[0].length <= ind) break;
      end = k;
    }
    return [i, end];
  }
  const from = offsets[i];
  const at = t.slice(from).search(new RegExp(`(?<![\\w$])${esc(name)}(?![\\w$])`));
  let p = at < 0 ? from : from + at;
  // past the parameter list (types can hold braces), then to the body
  const paren = t.indexOf("(", p);
  const brace0 = t.indexOf("{", p);
  if (paren > -1 && (brace0 < 0 || paren < brace0)) { const e = matchBrace(t, paren); if (e > 0) p = e; }
  for (let k = p; k < t.length; k++) {
    const ch = t[k];
    if (ch === "{") { const e = matchBrace(t, k); return [i, e < 0 ? lines.length - 1 : lineAt(offsets, e)]; }
    if (ch === ";") return [i, lineAt(offsets, k)]; // abstract, or an expression body on one statement
    // Swift has no ";": a line that opens no body, and isn't continued on the next, is the whole declaration
    // (continued: the line ends in an operator or `where`, past any comment; or the next starts with `{`, `->`, `where`,
    // effects, an operator or the `)`, `]` or `>` that closes a list. A `?` at the end is an optional type, not a ternary.)
    if (sw && ch === "/" && t[k + 1] === "/") { const n = t.indexOf("\n", k); if (n < 0) break; k = n - 1; continue; } // a comment: its { opens nothing
    if (sw && ch === "\n" && !/(->|[=(,+\-:&|.<]|\bwhere)\s*$/.test(swCode(t.slice(offsets[lineAt(offsets, k)], k)))
      && !/^\s*(\{|->|where\b|async\b|throws\b|rethrows\b|[.&|,:=?)\]>])/.test(t.slice(k + 1, k + 400).replace(/^(?:\s*(?:\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/))+/, ""))) return [i, lineAt(offsets, k)];
    if (ch === "=" && t[k + 1] === ">") { // arrow: a braced body or one expression
      let q = k + 2; while (/\s/.test(t[q])) q++;
      if (t[q] === "{") { const e = matchBrace(t, q); return [i, e < 0 ? lines.length - 1 : lineAt(offsets, e)]; }
      let d = 0;
      for (; q < t.length; q++) { const c = t[q]; if ("([{".includes(c)) d++; else if (")]}".includes(c)) { if (--d < 0) break; } else if ((c === ";" || c === ",") && d === 0) break; else if (c === "\n" && d === 0 && !/[=(,+\-?:&|.]\s*$/.test(t.slice(offsets[lineAt(offsets, q)], q))) break; }
      return [i, lineAt(offsets, q - 1)];
    }
    if (ch === "=" && t[k + 1] !== "=" && /\bfun\b/.test(lines[i])) { const nl = t.indexOf("\n", k); return [i, lineAt(offsets, nl < 0 ? t.length - 1 : nl - 1)]; } // Kotlin "fun x() = …"
  }
  return [i, i];
}
function lineAt(offsets, pos) { let lo = 0, hi = offsets.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (offsets[m] <= pos) lo = m; else hi = m - 1; } return lo; }

// The blocks of a type in the file, as [first line, last line]: its declaration, the first that is code (not a type a
// comment or a string names), and with `multi` any more of that type (Swift extensions, Rust impl blocks). With none in
// code, the first line that names it, as before. A block that opens and closes on its line is [line, line, column after
// its {]. Outer.Inner: Inner's blocks inside Outer's (in Swift, or `extension Outer.Inner`), when the file has Outer.
function ownerBlocks(t, lines, offsets, owner, py, sw, multi, mask = notCode(t, py)) {
  const outer = owner.split("."), own = outer.pop();
  const re = sw ? new RegExp(`\\b(class|struct|enum|protocol|actor|extension)\\s+(\\w+\\.)*${esc(own)}(?![\\w.])`) // extension Outer.Type is Type's
    : new RegExp(`\\b(class|interface|struct|enum|record|object|trait|impl\\b[^{};\\n]{0,300}?\\bfor|impl(<[^{};\\n]{0,200}?>)?|type)\\s+${esc(own)}\\b`);
  const pyClass = new RegExp(`^\\s*class\\s+${esc(own)}\\b`), all = new RegExp(re.source, "g");
  const inCode = (i) => (py && pyClass.test(lines[i])) || [...lines[i].matchAll(all)].some((m) => !mask[offsets[i] + m.index]);
  const alias = (i) => /^\s*type\s+\w+\s*=/.test(lines[i]);
  let cis = lines.map((l, i) => (re.test(l) || (py && pyClass.test(l)) ? i : -1)).filter((i) => i > -1);
  if (outer.length) {
    const parent = ownerBlocks(t, lines, offsets, outer.join("."), py, sw, multi, mask), full = new RegExp(`\\bextension\\s+(\\w+\\.)*${[...outer, own].map(esc).join("\\.")}(?![\\w.])`);
    if (parent.length) cis = cis.filter((i) => (sw && /\bextension\s/.test(swCode(lines[i])) ? full.test(swCode(lines[i])) : parent.some(([a, b]) => i >= a && i <= b)));
  }
  const code = cis.filter((i) => inCode(i) && !alias(i));
  if (code.length) cis = multi ? code : code.slice(0, 1);
  else { const decl = cis.filter((i) => !/^\s*(\*|\/\*|#(?!\[)|"|')/.test(lines[i]) && !alias(i)); cis = (decl.length ? decl : cis).slice(0, 1); }
  const ranges = [];
  let last = -1;
  for (const ci of cis) {
    if (ci <= last) continue;
    const [, ce] = bodyOf(t, lines, offsets, ci, own, py, sw), open = ce === ci && !py ? (sw ? swCode(lines[ci]) : lines[ci]).indexOf("{") : -1;
    ranges.push(open > -1 ? [ci, ci, open + 1] : [ci + 1, ce]);
    last = Math.max(last, ce);
  }
  return ranges;
}

export function extract(repo, ref) {
  const r = parseRef(ref);
  const abs = path.join(repo, r.file);
  let t;
  try { t = fs.readFileSync(abs, "utf8"); } catch { return { ref, file: r.file, error: "file not found" }; }
  const lines = t.split("\n"), offsets = []; let o = 0; for (const l of lines) { offsets.push(o); o += l.length + 1; }
  const py = INDENT_LANGS.has(path.extname(r.file)), sw = path.extname(r.file) === ".swift";
  const lang = path.extname(r.file).slice(1);
  if (!r.name && !r.from) return { ref, file: r.file, lang, wholeFile: true, lines: lines.length, hash: hash(t) };
  let s, e, line, name = r.name;
  if (r.from) {
    if (r.from > lines.length) return { ref, file: r.file, error: `the file has only ${lines.length} lines` };
    s = r.from - 1; e = Math.min(lines.length, r.to) - 1; line = r.from; name = `lines ${r.from}–${e + 1}`;
  } else {
    let lo = 0, hi = lines.length - 1;
    const ranges = [];
    if (r.owner) { // search only inside the named class/struct/impl (Go receivers count too)
      const own = r.owner.split(".").pop(), goRecv = new RegExp(`^func\\s+\\(\\s*\\w*\\s*\\*?${esc(own)}\\b`);
      if (lines.some((l) => goRecv.test(l))) { lo = 0; hi = lines.length - 1; r.goRecv = goRecv; }
      else {
        ranges.push(...ownerBlocks(t, lines, offsets, r.owner, py, sw, sw || lang === "rs"));
        if (!ranges.length) return { ref, file: r.file, error: `no ${own} in the file` };
        [lo, hi] = ranges[0];
      }
    }
    let hits = 0; s = -1;
    for (const [a, b, col] of ranges.length ? ranges : [[lo, hi]]) {
      for (let i = a; i <= b && s < 0; i++) {
        if (!declLine(col ? lines[i].slice(col) : lines[i], r.name, py, sw, lang === "rs")) continue;
        if (r.goRecv && !r.goRecv.test(lines[i])) continue;
        if (++hits === r.nth) s = i;
      }
      if (s > -1) break;
    }
    if (s < 0) return { ref, file: r.file, error: hits ? `only ${hits} declaration${hits > 1 ? "s" : ""} of ${r.name}` : `no declaration of ${r.name}` };
    if (sw && !r.owner && r.nth === 1 && new RegExp(`^\\s*${SW_ATTRS}((public|private|internal|fileprivate|package)\\s+)*extension\\s`).test(lines[s])) {
      const decl = typeLine(esc(r.name), true), mask = notCode(t, py); // the type, past its extension (not one in a comment or a string)
      const own = lines.findIndex((l, n) => n > s && decl.test(l) && !/\bextension\s/.test(swCode(l)) && !mask[offsets[n] + l.search(/\S/)]);
      if (own > -1) s = own;
    }
    [, e] = bodyOf(t, lines, offsets, s, r.name, py, sw);
    line = s + 1;
    s = withDocs(lines, s, py, sw);
  }
  let body = dedent(lines.slice(s, e + 1));
  const total = e - (line - 1) + 1;
  let cut = false;
  if (body.length > MAX_LINES) { body = body.slice(0, MAX_LINES); cut = true; }
  const code = body.join("\n") + (cut ? `\n… (cut at ${MAX_LINES} lines)` : "");
  return { ref, file: r.file, name, lang, line, lines: total, code, hash: hash(code) };
}

export const hash = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);
