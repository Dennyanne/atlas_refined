// atlas_refined: every refinement still finds its place in upstream viewer.html. After "Sync fork", a failure here
// names the change whose upstream text moved; re-anchor it in skills/atlas/refined/ (see FORK.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { refine, groups } from "../skills/atlas/refined/refine.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const viewer = fs.readFileSync(path.join(root, "skills", "atlas", "viewer.html"), "utf8");

test("every refinement applies to upstream viewer.html", () => {
  const { skipped } = refine(viewer);
  assert.deepEqual(skipped.map((g) => `${g.name}: ${g.why}`), []);
});

test("the refined page's scripts still parse", () => {
  const { html } = refine(viewer);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1].replace("/*__DATA__*/null", "null"));
  assert.ok(scripts.length > 0);
  for (const s of scripts) assert.doesNotThrow(() => new vm.Script(s));
});

test("the refined page has the ELK routing, one-line headers and Korean labels", () => {
  const { html } = refine(viewer);
  assert.match(html, /"elk\.hierarchyHandling": "INCLUDE_CHILDREN"/);
  assert.match(html, /\.n\.open\{display:flex/);
  assert.match(html, /이 상자 설명/);
  assert.match(html, /Always answer in Korean/);
});

test("the refined layout still draws rule breaks and cycles, in Korean", () => {
  const { html } = refine(viewer);
  assert.match(html, /t\.bad \|\|= e\.bad; t\.cyc \|\|= e\.cyc/, "layout-edges.js marks trunks that break a rule or go round a cycle");
  assert.match(html, /cycOf = new Map\(\)/);
  assert.match(html, /"규칙 위반"/);
  assert.match(html, />핫스팟<\/button>/);
  assert.match(html, />찾기<\/button>/);
  assert.match(html, /btn\("이걸 쓰는 곳 보기", "impact"\)/);
  assert.match(html, />모두 열기<\/button>/);
  assert.match(html, />내보내기<\/button>/);
  assert.match(html, /btn\("Mermaid로 복사", "x-mmd"\)/);
  assert.match(html, /placeholder="상자, 파일, 테이블 찾기…"/);
  assert.match(html, /지도에서 이 파일을 import하는 곳이 없어요/);
  assert.match(html, /점선 테두리는 아무것도 import하지 않는 코드예요/);
  assert.match(html, />이 브랜치<\/button>/);
  assert.match(html, /<option value="inst">불안정도<\/option>/);
  assert.match(html, /쓰이는 곳: 상자 밖에서/);
  assert.match(html, /<option value="ppl">사람<\/option>/);
  assert.doesNotMatch(html, /"breaks a rule"/);
});

test("a refinement whose upstream text is gone is skipped, not half applied", () => {
  const broken = viewer.replace("function visibleEdges() {", "function visibleEdgesRenamed() {");
  const { html, skipped } = refine(broken);
  assert.ok(skipped.some((g) => g.name === "layout"));
  assert.ok(!html.includes("INCLUDE_CHILDREN"), "layout must not be partly applied");
  assert.ok(html.includes("이 상자 설명"), "other refinements still apply");
});

test("groups have unique names", () => {
  const names = groups().map((g) => g.name);
  assert.equal(new Set(names).size, names.length);
});
