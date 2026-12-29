// Run the diff card with a stored patch and just the page globals it reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const viewer = fs.readFileSync(new URL("../skills/atlas/viewer.html", import.meta.url), "utf8");
const source = viewer.match(/^async function showDiff\(path\) \{[\s\S]*?^\}/m)?.[0];

test("the diff card hides file headers but keeps changes that look like them", async () => {
  const patch = [
    "diff --git a/count.js b/count.js",
    "index 0123456..1234567 100644",
    "--- a/count.js",
    "+++ b/count.js",
    "@@ -1 +1 @@",
    "--- count;",
    "+++ count;",
  ].join("\n");
  const files = new Map([["count.js", { commits: ["one"] }]]);
  const body = {};
  const page = {
    cur: true, chg: new Map([["f:count.js", { files }]]), H: {}, esc: String,
    byH: new Map([["one", { files: [{ p: "count.js" }], sh: "one", s: "Increment" }]]),
    diffBox: { dataset: {}, classList: { add() {} } },
    document: { getElementById: (id) => id === "diffB" ? body : { style: {} } },
    loadDiffs: async () => ({ one: { "count.js": patch } }),
  };
  await vm.runInNewContext(source + '\nshowDiff("count.js")', page);
  assert.doesNotMatch(body.innerHTML, /diff --git|index 0123456|--- a\/count\.js|\+\+\+ b\/count\.js/);
  assert.match(body.innerHTML, /<div class="rm">--- count;<\/div>/);
  assert.match(body.innerHTML, /<div class="ad">\+\+\+ count;<\/div>/);
});
