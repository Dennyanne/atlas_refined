// atlas_refined: changes laid over the upstream viewer.html when a page is built, so viewer.html itself stays as
// upstream ships it and "Sync fork" rarely conflicts. Each change finds a piece of upstream text and replaces it.
// When upstream rewrites that text, the change is skipped with a warning (the page then behaves like upstream there)
// and `npm test` fails in test/refined.test.mjs, which names what to re-anchor.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(here, f), "utf8");

// a slice of upstream text from `start` up to (not including) `end`
const between = (start, end) => ({ start, end });

// Each group applies whole or not at all: half a layout would break the page.
export function groups() {
  const ko = JSON.parse(read("ko.json"));
  return [
    {
      name: "layout",
      why: "arrows routed by ELK around boxes, gateways as ELK ports, labels placed by ELK",
      edits: [
        { cut: between("function graph() {", '\nconst world = document.getElementById("world")'), with: read("layout-graph.js").trimEnd() + "\n" },
        { find: "let raw = null;\nasync function layout() { raw = await elk.layout(graph()); return place(); }", with: read("layout-run.js").trimEnd() },
        { cut: between("function visibleEdges() {", "  if (chg) for (const [list, cls] of [[span.add"), with: read("layout-edges.js").trimEnd() + "\n" },
        { find: "${paths}${dots}${labels}`;", with: "${paths}${heads}${dots}${labels}`;" },
        { find: ".e.hot{stroke-opacity:.95}", with: ".e.hot{stroke-opacity:.95}\n.ah{fill:var(--ink);fill-opacity:.72}.ah.hot{fill-opacity:1}.dim .ah:not(.hot){fill-opacity:.1}" },
        // placements saved against the upstream layout would pin boxes where it put them
        { find: 'localStorage.getItem(KEY + ":placed")', with: 'localStorage.getItem(KEY + ":placed:v2")' },
        { find: 'localStorage.setItem(KEY + ":placed",', with: 'localStorage.setItem(KEY + ":placed:v2",' },
      ],
    },
    {
      name: "open-header",
      why: "an open box keeps its name and summary on one line instead of wrapping under its children",
      edits: [
        { find: ".n.open b{display:inline;font-size:17px}", with: ".n.open{display:flex;align-items:baseline;gap:10px;white-space:nowrap}\n.n.open b{display:block;flex:none;font-size:17px}" },
        { find: ".n.open .s{display:inline;margin-left:10px;-webkit-line-clamp:unset}", with: ".n.open .s{display:block;flex:1 1 0;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;-webkit-line-clamp:unset}" },
      ],
    },
    { name: "korean-answers", why: "Claude answers in Korean", edits: ko.answers.map(([find, w]) => ({ find, with: w })) },
    // each label on its own: one renamed upstream label only leaves that label in English
    ...ko.ui.map(([find, w, all], i) => ({ name: `korean-ui-${i + 1}`, why: `"${find.slice(0, 40)}" in Korean`, edits: [{ find, with: w, all: all === "all" }] })),
  ];
}

function applyEdit(s, e) {
  if (e.cut) {
    const a = s.indexOf(e.cut.start), b = a < 0 ? -1 : s.indexOf(e.cut.end, a);
    if (a < 0 || b < 0 || s.indexOf(e.cut.start, a + 1) >= 0) return null;
    return s.slice(0, a) + e.with + s.slice(b);
  }
  if (e.all) return s.includes(e.find) ? s.split(e.find).join(e.with) : null;
  const a = s.indexOf(e.find);
  if (a < 0 || s.indexOf(e.find, a + 1) >= 0) return null; // missing, or not unique
  return s.slice(0, a) + e.with + s.slice(a + e.find.length);
}

// Returns the refined template and the groups that could not be applied.
export function refine(tpl) {
  const skipped = [];
  for (const g of groups()) {
    let s = tpl;
    for (const e of g.edits) { s = applyEdit(s, e); if (s === null) break; }
    if (s === null) skipped.push(g); else tpl = s;
  }
  return { html: tpl, skipped };
}

// The template build.mjs uses: upstream viewer.html with the refinements laid over it.
export function refinedTemplate(viewerPath) {
  const { html, skipped } = refine(fs.readFileSync(viewerPath, "utf8"));
  for (const g of skipped) console.warn(`atlas_refined: skipped "${g.name}" (${g.why}): upstream viewer.html changed there. Run npm test.`);
  return html;
}
