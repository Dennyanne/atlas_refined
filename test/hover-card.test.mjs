// The hover card: showTip() from viewer.html, run on its own with the few page globals it reads.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const viewer = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "atlas", "viewer.html");
const source = fs.readFileSync(viewer, "utf8").replace(/\r\n/g, "\n").match(/^function showTip\(id\) \{\n[\s\S]*?^\}/m)?.[0];

function hover(node, { flows = [], changes = null } = {}) {
  const shown = new Set();
  const tip = { innerHTML: "", classList: { add: (c) => shown.add(c) } };
  const page = {
    tip, chg: changes, TROWS: 8, N: new Map([[node.id, node]]), kids: new Map(),
    esc: (s) => String(s ?? ""), kilo: String, canOpen: () => true, isOpen: () => false, flowsOf: () => flows,
    // atlas_refined's own additions to the card (rules, impact, cycles, hotspots, metrics), all off here
    D: {}, chains: new Map([[node.id, [node.id]]]), impact: null, cycOf: new Map(), heat: false, metric: null,
  };
  vm.runInNewContext(`${source}\nshowTip(${JSON.stringify(node.id)});`, page);
  assert.ok(shown.has("on"), "the card is shown");
  return tip.innerHTML;
}

const box = { id: "loans", kind: "group", name: "Loan rules", summary: "Who can borrow what", files: 3, lines: 120 };

test("hovering a box shows its name, summary and size", () => {
  const card = hover(box);
  assert.match(card, /Loan rules/);
  assert.match(card, /Who can borrow what/);
  assert.match(card, /3 files/);
  assert.doesNotMatch(card, /Flow:/);
});

test("hovering a box a flow passes through names the flow, and says when it is out of date", () => {
  const card = hover(box, { flows: [{ title: "Checkout" }, { title: "Refund", stale: 1 }] });
  assert.match(card, /Flow: Checkout<br>Flow: Refund \(out of date\)/);
});

test("hovering a changed box shows what changed", () => {
  const files = new Map([["lib/loans.ts", { p: "lib/loans.ts", st: "M", add: 4, del: 1 }]]);
  const card = hover(box, { changes: new Map([["loans", { add: 4, del: 1, files }]]) });
  assert.match(card, /loans\.ts \+4 −1/);
});
