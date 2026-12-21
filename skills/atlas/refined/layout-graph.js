// atlas_refined: replaces graph() in viewer.html (see refine.mjs)
// Layout and arrows come from one ELK pass over the whole open tree (hierarchyHandling INCLUDE_CHILDREN):
// every arrow that will be drawn is in the layout, so ELK keeps connected boxes side by side, routes the arrows
// around boxes instead of through them, and reserves room for gateway labels.
const LAYOUT_OPTIONS = {
  "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.hierarchyHandling": "INCLUDE_CHILDREN",
  "elk.edgeRouting": "ORTHOGONAL", "elk.edgeLabels.placement": "CENTER", "elk.edgeLabels.inline": "true",
  "elk.spacing.nodeNode": "28", "elk.layered.spacing.nodeNodeBetweenLayers": "64",
  "elk.spacing.edgeNode": "16", "elk.layered.spacing.edgeNodeBetweenLayers": "18",
  "elk.spacing.edgeEdge": "9", "elk.layered.spacing.edgeEdgeBetweenLayers": "9",
  "elk.spacing.edgeLabel": "4", "elk.spacing.labelNode": "8",
  "elk.spacing.componentComponent": "40", "elk.aspectRatio": "1.6",
  "elk.layered.cycleBreaking.strategy": "GREEDY",
  "elk.layered.crossingMinimization.strategy": "LAYER_SWEEP", "elk.layered.thoroughness": "30",
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX", "elk.layered.mergeEdges": "false",
  "elk.layered.mergeHierarchyEdges": "true", "elk.separateConnectedComponents": "true",
};
const labelFont = (() => { const c = document.createElement("canvas").getContext("2d"); c.font = "500 12px Inter, sans-serif"; return c; })();
const headerFont = (() => { const c = document.createElement("canvas").getContext("2d"); return (font, t) => { c.font = font; return c.measureText(t || "").width; }; })();
// an open box is at least wide enough for its name and the start of its summary on one line
const headerWidth = (n) => Math.ceil(26 + headerFont('600 17px "Space Grotesk", Inter, sans-serif', n.name) + (n.summary ? 10 + Math.min(220, headerFont("13px Inter, sans-serif", n.summary)) : 0));
const labelWidth = (s) => Math.ceil(labelFont.measureText(s).width) + 18;
const trunkLabel = (t) => (t.bad ? "breaks a rule" : [...t.l].slice(0, 2).join(" · "));
const labelled = (t) => t.bad || (zone(t.a) !== zone(t.b) && t.w > 2);
// One ELK edge per trunk (between the two children of the lowest common open box) and one per branch
// (from a box inside an open box to that box's gateway, an ELK port), so the layout sees exactly what is drawn.
const routeDir = new Map(), branchSegs = new Map(); // ELK edge id -> true when it runs from the trunk's a side to its b side
function graph() {
  // every trunk is laid out, also those that only show while something is selected, so those get a clean route too
  const { trunks, branches } = bundles(visible);
  const edgesAt = new Map(), portsAt = new Map();
  const add = (box, edge) => (edgesAt.get(box) || edgesAt.set(box, []).get(box)).push(edge);
  const portOf = (box, k) => { const id = box + "@" + k; const ps = portsAt.get(box) || portsAt.set(box, []).get(box); if (!ps.some((p) => p.id === id)) ps.push({ id, width: 1, height: 1 }); return id; };
  routeDir.clear();
  for (const [k, t] of trunks) {
    const fwd = t.ab >= t.ba;
    const ea = isOpen(t.a) ? portOf(t.a, k) : t.a, eb = isOpen(t.b) ? portOf(t.b, k) : t.b;
    const edge = { id: "T:" + k, sources: [fwd ? ea : eb], targets: [fwd ? eb : ea] };
    routeDir.set(edge.id, fwd);
    const lab = trunkLabel(t);
    if (lab && labelled(t)) edge.labels = [{ text: lab, width: labelWidth(lab), height: 22, layoutOptions: { "elk.edgeLabels.inline": "true" } }];
    add(t.box, edge);
  }
  // a branch climbs out one open box at a time, gateway to gateway, so lines from one group share its gateway
  branchSegs.clear();
  for (const br of branches.values()) {
    const t = trunks.get(br.trunk);
    if (!t) continue;
    const out = (br.box === t.a) === (t.ab >= t.ba);
    const c = chains.get(br.n), from = c.indexOf(br.box);
    let inner = br.n, innerBox = br.n;
    for (let j = c.length - 2; j >= from; j--) {
      const box = c[j], p = portOf(box, br.trunk), id = "B:" + br.trunk + ":" + inner;
      let sg = branchSegs.get(id);
      if (!sg) {
        sg = { id, trunk: br.trunk, ends: [box, innerBox], fromPort: inner !== br.n, out, w: 0, ns: new Set() };
        branchSegs.set(id, sg);
        add(box, { id, sources: [out ? inner : p], targets: [out ? p : inner] });
      }
      sg.w += br.w; sg.ns.add(br.n);
      inner = p; innerBox = box;
    }
  }
  const build = (id) => {
    const n = N.get(id);
    if (isOpen(id)) {
      const top = id === D.root ? 20 : 50;
      // an open box holding only files or tables is laid out on its own first, so loose files pack into a block instead of one long column
      const leafBox = id !== D.root && kids.get(id).every((c) => !canOpen(c));
      return { id, layoutOptions: { ...LAYOUT_OPTIONS, "elk.padding": `[top=${top},left=18,bottom=18,right=18]`, ...(leafBox ? { "elk.hierarchyHandling": "SEPARATE_CHILDREN" } : {}), ...(id !== D.root ? { "elk.nodeSize.constraints": "MINIMUM_SIZE", "elk.nodeSize.minimum": `(${headerWidth(n)}, 80)` } : {}) }, ports: portsAt.get(id) || [], children: kids.get(id).map(build), edges: edgesAt.get(id) || [] };
    }
    const [width, height] = size(n);
    return { id, width, height };
  };
  return build(D.root);
}
