// The flow page's side panel: the resizing code from viewer.html, run on its own with stand-ins for the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const viewer = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "skills", "flow", "viewer.html");
const source = fs.readFileSync(viewer, "utf8").replace(/\r\n/g, "\n").match(/^\/\/ panel width:[\s\S]*?(?=^const step=)/m)?.[0];

const DEFAULT = 600;
function panel({ saved, innerWidth = 1600 } = {}) {
  const store = new Map(saved ? [["flow-panel-width", String(saved)]] : []), on = {}, win = {};
  let pw = "";
  const width = () => parseInt(pw, 10) || DEFAULT;
  const grip = { addEventListener: (t, f) => { on[t] = f; }, setPointerCapture() {} };
  const side = { getBoundingClientRect: () => ({ left: page.innerWidth - width() }), get offsetWidth() { return width(); } };
  const page = {
    innerWidth, $: (id) => ({ grip, side })[id],
    document: {
      documentElement: { get clientWidth() { return page.innerWidth; }, style: { setProperty: (_, v) => { pw = v; }, removeProperty: () => { pw = ""; } } },
      body: { classList: { add() {}, remove() {} } },
    },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    addEventListener: (t, f) => { win[t] = f; },
  };
  vm.runInNewContext(source, page);
  return {
    width, saved: () => store.get("flow-panel-width"),
    drag(from, to) { on.pointerdown({ button: 0, pointerId: 1, clientX: from }); on.pointermove({ pointerId: 1, clientX: to }); on.pointerup({ pointerId: 1 }); },
    key(key) { let stopped = false; on.keydown({ key, preventDefault() {}, stopPropagation() { stopped = true; } }); return stopped; },
    doubleClick: () => on.dblclick(),
    resizeWindow(w) { page.innerWidth = w; win.resize(); },
  };
}

test("dragging the panel's edge resizes it, and the next page opens at that width", () => {
  const p = panel();
  p.drag(1000, 750);
  assert.equal(p.width(), DEFAULT + 250);
  assert.equal(p.saved(), "850");
  assert.equal(panel({ saved: p.saved() }).width(), 850);
});

test("a click on the edge changes nothing, and a double-click puts the width back", () => {
  const p = panel({ saved: 850 });
  p.drag(750, 751);
  assert.equal(p.width(), 850);
  p.doubleClick();
  assert.equal(p.width(), DEFAULT);
  assert.equal(p.saved(), undefined);
});

test("the panel never covers the whole graph or shrinks out of use", () => {
  const p = panel();
  p.drag(1000, -5000);
  assert.equal(p.width(), 1540);
  p.drag(60, 5000);
  assert.equal(p.width(), 320);
});

test("a small window narrows the panel for now, and the chosen width comes back with the room", () => {
  const p = panel({ saved: 1000 });
  p.resizeWindow(800);
  assert.equal(p.width(), 740);
  p.resizeWindow(1600);
  assert.equal(p.width(), 1000);
});

test("arrow keys on the edge resize it instead of stepping through the flow", () => {
  const p = panel();
  assert.equal(p.key("ArrowLeft"), true);
  assert.equal(p.width(), DEFAULT + 40);
  assert.equal(p.key("Escape"), false, "other keys still reach the page");
});
