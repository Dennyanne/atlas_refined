// Pulls one function (with the doc comment and annotations above it) out of a source file, for the flow page's
// box panel, and fingerprints it so a later atlas build can tell when the code under a flow has changed.
//
// A code ref is "path", "path#name", "path#name:2" (the 2nd declaration of that name), "path#Class.name"
// (only inside that class, struct or impl) or "path#L10-40" (a line range).
// Brace languages (Java, Kotlin, Groovy, Scala, C#, C/C++, JS/TS, Go, Rust, Swift, PHP) are matched by braces,
// skipping strings and comments; Python and Ruby-less indentation languages by indentation.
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

function declLine(line, name, py) {
  const N = esc(name);
  if (py) return new RegExp(`^\\s*(async\\s+)?(def|class)\\s+${N}\\b`).test(line);
  if (CONTROL.test(line) || /^\s*(\*|\/\*|\/\/|#(?!\[))/.test(line)) return false; // control flow, or a comment
  if (new RegExp(`^\\s*(export\\s+)?(default\\s+)?(abstract\\s+|final\\s+|sealed\\s+|data\\s+|public\\s+|private\\s+|internal\\s+)*(class|interface|struct|enum|record|object|trait|impl|type)\\s+${N}\\b`).test(line)) return true;
  if (new RegExp(`^\\s*func\\s+(\\([^)]*\\)\\s*)?${N}\\s*[\\[(]`).test(line)) return true; // Go
  if (new RegExp(`\\b(fn|fun|def|function\\*?|sub)\\s+(<[^>]*>\\s*)?(\\w+\\.)?${N}\\s*[<(]`).test(line)) return true; // Rust, Kotlin, Groovy, JS
  if (new RegExp(`\\b(const|let|var|val)\\s+${N}\\s*(:[^=]+)?=\\s*(async\\s*)?(function\\b|\\(|[\\w$]+\\s*=>|<)`).test(line)) return true; // arrow functions
  if (valueDecl(line, name)) return true; // a constant or value: "const loans = pgTable(…)", "val MAX = 5"
  if (new RegExp(`^\\s*(readonly\\s+|static\\s+|public\\s+|private\\s+|protected\\s+)*${N}\\s*(:[^=]+)?=\\s*(async\\s*)?(\\(|function\\b|[\\w$]+\\s*=>)`).test(line)) return true; // class field arrows
  if (new RegExp(`^\\s*${N}\\s*:\\s*(async\\s*)?(function\\b|\\()`).test(line)) return true; // object literal
  // a method or C-style function: "<modifiers/type> name(" with nothing call-like before it
  const m = line.match(new RegExp(`^(.*?)(?<![\\w$.])${N}\\s*(<[^()]*>)?\\s*\\(`));
  if (!m) return false;
  const before = m[1];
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

function withDocs(lines, start, py) {
  let s = start;
  const doc = py ? /^\s*(@|#)/ : /^\s*(\*|\/\*\*?|\*\/|\/\/|@|#\[|\[[A-Z])/;
  while (s > 0 && doc.test(lines[s - 1]) && lines[s - 1].trim()) s--;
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
function bodyOf(t, lines, offsets, i, name, py) {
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

export function extract(repo, ref) {
  const r = parseRef(ref);
  const abs = path.join(repo, r.file);
  let t;
  try { t = fs.readFileSync(abs, "utf8"); } catch { return { ref, file: r.file, error: "file not found" }; }
  const lines = t.split("\n"), offsets = []; let o = 0; for (const l of lines) { offsets.push(o); o += l.length + 1; }
  const py = INDENT_LANGS.has(path.extname(r.file));
  const lang = path.extname(r.file).slice(1);
  if (!r.name && !r.from) return { ref, file: r.file, lang, wholeFile: true, lines: lines.length, hash: hash(t) };
  let s, e, line, name = r.name;
  if (r.from) {
    if (r.from > lines.length) return { ref, file: r.file, error: `the file has only ${lines.length} lines` };
    s = r.from - 1; e = Math.min(lines.length, r.to) - 1; line = r.from; name = `lines ${r.from}–${e + 1}`;
  } else {
    let lo = 0, hi = lines.length - 1;
    if (r.owner) { // search only inside the named class/struct/impl (Go receivers count too)
      const own = r.owner.split(".").pop();
      const ci = lines.findIndex((l) => new RegExp(`\\b(class|interface|struct|enum|record|object|trait|impl(<[^>]*>)?(\\s+[\\w:<>]+\\s+for)?|type)\\s+${esc(own)}\\b`).test(l) || (py && new RegExp(`^\\s*class\\s+${esc(own)}\\b`).test(l)));
      const goRecv = new RegExp(`^func\\s+\\(\\s*\\w*\\s*\\*?${esc(own)}\\b`);
      if (ci > -1 && !lines.some((l) => goRecv.test(l))) { const [, ce] = bodyOf(t, lines, offsets, ci, own, py); lo = ci + 1; hi = ce; }
      else if (lines.some((l) => goRecv.test(l))) { lo = 0; hi = lines.length - 1; r.goRecv = goRecv; }
      else return { ref, file: r.file, error: `no ${own} in the file` };
    }
    let hits = 0; s = -1;
    for (let i = lo; i <= hi; i++) {
      if (!declLine(lines[i], r.name, py)) continue;
      if (r.goRecv && !r.goRecv.test(lines[i])) continue;
      if (++hits === r.nth) { s = i; break; }
    }
    if (s < 0) return { ref, file: r.file, error: hits ? `only ${hits} declaration${hits > 1 ? "s" : ""} of ${r.name}` : `no declaration of ${r.name}` };
    [, e] = bodyOf(t, lines, offsets, s, r.name, py);
    line = s + 1;
    s = withDocs(lines, s, py);
  }
  let body = dedent(lines.slice(s, e + 1));
  const total = e - (line - 1) + 1;
  let cut = false;
  if (body.length > MAX_LINES) { body = body.slice(0, MAX_LINES); cut = true; }
  const code = body.join("\n") + (cut ? `\n… (cut at ${MAX_LINES} lines)` : "");
  return { ref, file: r.file, name, lang, line, lines: total, code, hash: hash(code) };
}

export const hash = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12);
