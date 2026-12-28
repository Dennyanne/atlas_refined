// The flow page's code blocks: hl() and lines() from viewer.html, run on their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const viewer = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "flow", "viewer.html");
const html = fs.readFileSync(viewer, "utf8").replace(/\r\n/g, "\n");
const source = [/^const esc=.*$/m, /^const KW=[\s\S]*?(?=^const open=)/m].map((re) => html.match(re)?.[0]).join("\n");
const render = (code, lang) => vm.runInNewContext(`${source}\nlines(hl(code,lang))`, { code, lang });
const rows = (out) => out.split('<span class="ln"').slice(1);
const text = (s) => s.replace(/^[^>]*>/, "").replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");

const JS = `/* Places an order.
   Checks stock first. */
function place(o) {

\tif (o < 1 && o > "x") return 'no';
    return save(o); // done
}`;

test("every source line is a row of its own, with its text unchanged", () => {
  assert.deepEqual(rows(render(JS, "js")).map(text), JS.split("\n"));
});

test("a row knows how far its line is indented, so a wrapped line can hang past it", () => {
  assert.deepEqual(rows(render(JS, "js")).map((r) => +r.match(/--i:(\d+)/)[1]), [0, 3, 0, 0, 4, 4, 0]);
});

test("a comment over several lines is closed and reopened in each row", () => {
  const out = rows(render(JS, "js"));
  for (const r of out) assert.equal((`<span${r}`.match(/<span/g)).length, (r.match(/<\/span>/g)).length, r);
  assert.match(out[1], /<span class="c">   Checks stock first\. \*\/<\/span>/);
  assert.doesNotMatch(out[2], /class="c"/);
});
