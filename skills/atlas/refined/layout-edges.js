// atlas_refined: replaces visibleEdges() … the trunk loop of renderEdges() in viewer.html (see refine.mjs)
function visibleEdges(has = (id) => pos.has(id)) {
  const m = new Map();
  for (const e of D.edges) {
    const s = rep(e.s), t = rep(e.t);
    if (s === t || !has(s) || !has(t) || chains.get(t).includes(s) || chains.get(s).includes(t)) continue;
    const fwd = s < t, k = fwd ? s + "|" + t : t + "|" + s;
    const v = m.get(k) || { a: fwd ? s : t, b: fwd ? t : s, ab: 0, ba: 0, abc: 0, bac: 0, w: 0, l: new Set(), bad: false, cyc: false };
    fwd ? v.ab++ : v.ba++; v.w += e.w; e.l.forEach((x) => v.l.add(x)); m.set(k, v);
    // only code importing code makes a cycle: not foreign keys, webhooks or other links the model draws by hand
    if (N.get(e.s).kind === "file" && N.get(e.t).kind === "file") fwd ? v.abc++ : v.bac++;
    if (BAD.has(e.s + ">" + e.t)) v.bad = true;
  }
  const list = [...m.values()];
  // cycles among the boxes shown: Tarjan's strongly connected components over the arrows as drawn
  const out = new Map(), idx = new Map(), low = new Map(), stack = [], on = new Set(); let i = 0;
  for (const v of list) { if (v.abc) (out.get(v.a) || out.set(v.a, []).get(v.a)).push(v.b); if (v.bac) (out.get(v.b) || out.set(v.b, []).get(v.b)).push(v.a); }
  cycOf = new Map();
  const visit = (x) => {
    idx.set(x, i); low.set(x, i++); stack.push(x); on.add(x);
    for (const y of out.get(x) || []) { if (!idx.has(y)) { visit(y); low.set(x, Math.min(low.get(x), low.get(y))); } else if (on.has(y)) low.set(x, Math.min(low.get(x), idx.get(y))); }
    if (low.get(x) !== idx.get(x)) return;
    const comp = []; let y; do { y = stack.pop(); on.delete(y); comp.push(y); } while (y !== x);
    if (comp.length > 1) for (const z of comp) cycOf.set(z, comp);
  };
  for (const x of out.keys()) if (!idx.has(x)) visit(x);
  for (const v of list) v.cyc = !!cycOf.get(v.a) && cycOf.get(v.a) === cycOf.get(v.b) && (v.abc > 0 || v.bac > 0);
  return list;
}
function side(r, other) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, ox = other.x + other.w / 2, oy = other.y + other.h / 2;
  if (other.x >= r.x + r.w) return [r.x + r.w, cy, 1, 0];
  if (other.x + other.w <= r.x) return [r.x, cy, -1, 0];
  return oy > cy ? [cx, r.y + r.h, 0, 1] : [cx, r.y, 0, -1];
}
const curve = (x1, y1, dx1, dy1, x2, y2, dx2, dy2) => {
  const d = Math.hypot(x2 - x1, y2 - y1), c = Math.max(24, Math.min(160, d / 2.4));
  const p = [x1, y1, x1 + dx1 * c, y1 + dy1 * c, x2 + dx2 * c, y2 + dy2 * c, x2, y2];
  return { d: `M${p[0]},${p[1]} C${p[2]},${p[3]} ${p[4]},${p[5]} ${p[6]},${p[7]}`, mx: 0.125 * p[0] + 0.375 * p[2] + 0.375 * p[4] + 0.125 * p[6], my: 0.125 * p[1] + 0.375 * p[3] + 0.375 * p[5] + 0.125 * p[7] };
};
// A gateway: the point on an open box's border where its arrows to one neighbour leave, lined up with that neighbour.
function port(box, other) {
  const r = pos.get(box), o = pos.get(other);
  const [x, y, dx, dy] = side(r, o);
  if (dx) return [x, Math.max(r.y + 50, Math.min(r.y + r.h - 16, o.y + o.h / 2)), dx, 0];
  return [Math.max(r.x + 20, Math.min(r.x + r.w - 20, o.x + o.w / 2)), y, 0, dy];
}
// Bundle: every visible edge becomes one trunk between the two children of its lowest common box, plus thin branches inside open boxes.
function bundles(has) {
  const trunks = new Map(), branches = new Map();
  for (const e of visibleEdges(has)) {
    const A = chains.get(e.a), B = chains.get(e.b);
    let i = 0; while (A[i] === B[i]) i++;
    const ca = A[i], cb = B[i], fwd = ca < cb, k = fwd ? ca + "|" + cb : cb + "|" + ca;
    const t = trunks.get(k) || trunks.set(k, { box: A[i - 1], a: fwd ? ca : cb, b: fwd ? cb : ca, ab: 0, ba: 0, w: 0, l: new Set(), ends: new Set(), es: [] }).get(k);
    if (fwd) { t.ab += e.ab; t.ba += e.ba; } else { t.ab += e.ba; t.ba += e.ab; }
    t.w += e.w; e.l.forEach((x) => t.l.add(x)); t.ends.add(e.a); t.ends.add(e.b); t.es.push(e); t.bad ||= e.bad; t.cyc ||= e.cyc;
    for (const [n, box, other] of [[e.a, ca, cb], [e.b, cb, ca]]) if (n !== box) {
      const bk = n + "|" + box + "|" + other;
      const br = branches.get(bk) || branches.set(bk, { n, box, other, w: 0, trunk: k }).get(bk);
      br.w += e.w;
    }
  }
  return { trunks, branches };
}
// quiet: inside a box only its strong connections show, and utility hubs stay silent, until something is selected
function keepShown(trunks, hotTrunk) {
  const maxW = new Map();
  for (const t of trunks.values()) maxW.set(t.box, Math.max(maxW.get(t.box) || 0, t.w));
  const isQuiet = (id) => chains.get(id).some((x) => N.get(x).quiet);
  for (const [k, t] of trunks) if (!(t.bad || (hotTrunk && hotTrunk(t)) || (!isQuiet(t.a) && !isQuiet(t.b) && !(t.box !== D.root && t.w < maxW.get(t.box) * 0.15)))) trunks.delete(k);
}
// ELK's route for one drawn line, while every box it touches still sits where ELK put it (a dragged box falls back to a curve).
function routeOf(id, ends) {
  const r = routes.get(id);
  if (!r) return null;
  for (const n of ends) for (const x of chains.get(n)) { const p = pos.get(x), q = elkPos.get(x); if (!p || !q || Math.abs(p.x - q.x) > 0.5 || Math.abs(p.y - q.y) > 0.5 || Math.abs(p.w - q.w) > 0.5 || Math.abs(p.h - q.h) > 0.5) return null; }
  return r;
}
// rounded orthogonal polyline
function polyD(pts, rad = 10) {
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1], [x, y] = pts[i], [nx, ny] = pts[i + 1];
    const r = Math.min(rad, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    const ax = x + Math.sign(px - x) * r, ay = y + Math.sign(py - y) * r, bx = x + Math.sign(nx - x) * r, by = y + Math.sign(ny - y) * r;
    d += ` L${ax},${ay} Q${x},${y} ${bx},${by}`;
  }
  return d + ` L${pts.at(-1)[0]},${pts.at(-1)[1]}`;
}
const arrowD = ([px, py], [x, y]) => {
  const L = Math.hypot(x - px, y - py) || 1, ux = (x - px) / L, uy = (y - py) / L, s = 7.5, h = 3.6;
  return `M${x},${y} L${x - ux * s - uy * h},${y - uy * s + ux * h} L${x - ux * s + uy * h},${y - uy * s - ux * h} z`;
};
function renderEdges() {
  let W = 0, H = 0;
  for (const r of pos.values()) { W = Math.max(W, r.x + r.w); H = Math.max(H, r.y + r.h); }
  svg.setAttribute("width", W); svg.setAttribute("height", H);
  const hot = sel ? hotSet() : null;
  const { trunks, branches } = bundles();
  const sw = (w) => Math.min(4, 1.1 + Math.log2(w) * 0.45).toFixed(2);
  const end = (box, other) => (isOpen(box) ? port(box, other) : side(pos.get(box), pos.get(other)));
  const hotTrunk = (t) => hot && (t.a === sel || t.b === sel || t.ends.has(sel));
  let paths = "", dots = "", labels = "", heads = "";
  keepShown(trunks, hot ? hotTrunk : null);
  const routed = new Set();
  const placedLabels = [];
  const labelAt = (t, x, y, isHot) => {
    const lab = trunkLabel(t), lw = labelWidth(lab);
    placedLabels.push({ x: x - lw / 2, y: y - 11, w: lw, h: 22 });
    return `<g class="lb${isHot ? " hot" : ""}${t.bad ? " bad" : ""}"><rect x="${x - lw / 2}" y="${y - 11}" width="${lw}" height="22" rx="11"/><text x="${x}" y="${y + 4}" text-anchor="middle">${esc(lab)}</text></g>`;
  };
  // trunks ELK routed: the trunk runs gateway to gateway, each branch from a box inside to its gateway
  const brOf = new Map();
  for (const sg of branchSegs.values()) if (trunks.has(sg.trunk)) (brOf.get(sg.trunk) || brOf.set(sg.trunk, []).get(sg.trunk)).push(sg);
  for (const [k, t] of trunks) {
    const tr = routeOf("T:" + k, [t.a, t.b]);
    const brs = (brOf.get(k) || []).map((sg) => [sg, routeOf(sg.id, sg.ends)]);
    // a branch the layout doesn't know (it appeared only on selection) sends the whole trunk back to curves
    const want = [...branches.values()].filter((br) => br.trunk === k);
    const known = want.every((br) => brs.some(([sg]) => sg.ns.has(br.n)));
    if (!tr || !known || !brs.every(([, r]) => r)) continue;
    routed.add(k);
    const isHot = hotTrunk(t);
    // orient the trunk from a to b
    const pts = routeDir.get("T:" + k) ? tr.pts : [...tr.pts].reverse();
    for (const [sg, r] of brs) {
      const bHot = hot && [...sg.ns].some((n) => chains.get(n).includes(sel) || n === sel) || hot && (sg.ends[0] === sel);
      paths += `<path class="e br${bHot ? " hot" : ""}" stroke-width="${Math.min(2.2, 0.8 + Math.log2(sg.w) * 0.3).toFixed(2)}" d="${polyD(r.pts)}"/>`;
      // inner gateway: where a branch leaves a group inside the open box
      if (sg.fromPort) { const [x, y] = sg.out ? r.pts[0] : r.pts.at(-1); dots += `<circle class="gw${bHot ? " hot" : ""}" cx="${x}" cy="${y}" r="3.5"/>`; }
    }
    paths += `<path class="e${isHot ? " hot" : ""}${t.bad ? " bad" : t.cyc ? " cyc" : ""}${t.w <= 2 && !t.bad && !t.cyc ? " weak" : ""}" stroke-width="${sw(t.w)}" d="${polyD(pts)}"/>`;
    const cls = `ah${isHot ? " hot" : ""}`;
    if (t.ab) heads += `<path class="${cls}" d="${arrowD(pts.at(-2), pts.at(-1))}"/>`;
    if (t.ba) heads += `<path class="${cls}" d="${arrowD(pts[1], pts[0])}"/>`;
    for (const [box, [x, y]] of [[t.a, pts[0]], [t.b, pts.at(-1)]]) if (isOpen(box)) dots += `<circle class="gw${isHot ? " hot" : ""}" cx="${x}" cy="${y}" r="4.5"/>`;
    const lab = trunkLabel(t);
    if (lab && (labelled(t) || isHot || t.bad)) {
      if (tr.label) labels += labelAt(t, tr.label.x + tr.label.w / 2, tr.label.y + tr.label.h / 2, isHot);
      else { let best = null; for (let s = 0; s < pts.length - 1; s++) { const L = Math.abs(pts[s + 1][0] - pts[s][0]) + Math.abs(pts[s + 1][1] - pts[s][1]); if (!best || L > best.L) best = { L, x: (pts[s][0] + pts[s + 1][0]) / 2, y: (pts[s][1] + pts[s + 1][1]) / 2 }; } labels += labelAt(t, best.x, best.y, isHot); }
    }
  }
  for (const br of branches.values()) {
    if (!trunks.has(br.trunk) || routed.has(br.trunk)) continue;
    const [px, py, pdx, pdy] = end(br.box, br.other);
    const P = { x: px - 1, y: py - 1, w: 2, h: 2 };
    const [x1, y1, dx1, dy1] = side(pos.get(br.n), P);
    const c = curve(x1, y1, dx1, dy1, px, py, -pdx, -pdy);
    const isHot = hot && (br.n === sel || br.box === sel || br.other === sel || hotTrunk(trunks.get(br.trunk)) && trunks.get(br.trunk).ends.has(sel) && br.n === sel);
    paths += `<path class="e br${isHot ? " hot" : ""}" stroke-width="${Math.min(2.2, 0.8 + Math.log2(br.w) * 0.3).toFixed(2)}" d="${c.d}"/>`;
  }
  for (const [k, t] of trunks) {
    if (routed.has(k)) continue;
    const [x1, y1, dx1, dy1] = end(t.a, t.b), [x2, y2, dx2, dy2] = end(t.b, t.a);
    const c = curve(x1, y1, dx1, dy1, x2, y2, dx2, dy2);
    const isHot = hotTrunk(t);
    const ms = t.ba ? ' marker-start="url(#ah)"' : "", me = t.ab ? ' marker-end="url(#ah)"' : "";
    paths += `<path class="e${isHot ? " hot" : ""}${t.bad ? " bad" : t.cyc ? " cyc" : ""}${t.w <= 2 && !t.bad && !t.cyc ? " weak" : ""}" stroke-width="${sw(t.w)}" d="${c.d}"${ms}${me}/>`;
    for (const [box, x, y] of [[t.a, x1, y1], [t.b, x2, y2]]) if (isOpen(box)) dots += `<circle class="gw${isHot ? " hot" : ""}" cx="${x}" cy="${y}" r="4.5"/>`;
    const lab = trunkLabel(t);
    if (lab && (labelled(t) || isHot || t.bad)) labels += labelAt(t, c.mx, c.my, isHot);
  }
