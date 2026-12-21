// atlas_refined: replaces layout() in viewer.html (see refine.mjs)
let raw = null, routes = new Map(), elkPos = new Map();
async function layout() {
  // a hierarchical layout ELK can't finish falls back to boxes only (arrows then drawn as curves), so the page never stalls
  const g = graph();
  try { raw = await elk.layout(g); } catch { const strip = (n) => { n.edges = []; (n.children || []).forEach(strip); return n; }; raw = await elk.layout(strip(graph())); }
  elkPos = new Map();
  (function walk(n, ox, oy) { const x = ox + (n.x || 0), y = oy + (n.y || 0); elkPos.set(n.id, { x, y, w: n.width, h: n.height }); (n.children || []).forEach((c) => walk(c, x, y)); })(raw, 0, 0);
  routes = new Map();
  (function collect(n) {
    for (const e of n.edges || []) {
      const o = elkPos.get(e.container || n.id), s = e.sections?.[0];
      if (!s || !o) continue;
      const pts = [s.startPoint, ...(s.bendPoints || []), s.endPoint].map((p) => [p.x + o.x, p.y + o.y]);
      const L = e.labels?.[0];
      routes.set(e.id, { from: e.sources[0], pts, label: L && L.x != null ? { x: L.x + o.x, y: L.y + o.y, w: L.width, h: L.height } : null });
    }
    (n.children || []).forEach(collect);
  })(raw);
  return place();
}
