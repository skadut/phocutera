// Snapping maths, free of the DOM so it runs under node.
export const near = (v, cand, t) => {
  let best = null;
  for (const c of cand) if (Math.abs(c - v) < t && (best === null || Math.abs(c - v) < Math.abs(best - v))) best = c;
  return best;
};

// o: layer before the drag. hx, hy: side the handle is on (-1, 0, 1). w, h: size the pointer asks for.
export function fitSize(o, hx, hy, w, h, keep, xs, ys, t) {
  const edge = (hv, a, n, s) => hv > 0 ? a + s : a + n - s, size = (hv, a, n, c) => hv > 0 ? c - a : a + n - c;
  const cx = hx ? near(edge(hx, o.x, o.w, w), xs, t) : null, cy = hy ? near(edge(hy, o.y, o.h, h), ys, t) : null;
  if (!keep) {
    const guides = [];
    let W = w, H = h;
    if (cx !== null && size(hx, o.x, o.w, cx) >= 12) { W = size(hx, o.x, o.w, cx); guides.push(['x', cx]); }
    if (cy !== null && size(hy, o.y, o.h, cy) >= 12) { H = size(hy, o.y, o.h, cy); guides.push(['y', cy]); }
    return { w: W, h: H, guides };
  }
  // Keep proportions: the edge nearer its line snaps, the other side follows.
  const opts = [];
  if (cx !== null) { const W = size(hx, o.x, o.w, cx), H = h * (W / w); if (W >= 12 && H >= 12) opts.push({ d: Math.abs(edge(hx, o.x, o.w, w) - cx), W, H, g: ['x', cx] }); }
  if (cy !== null) { const H = size(hy, o.y, o.h, cy), W = w * (H / h); if (W >= 12 && H >= 12) opts.push({ d: Math.abs(edge(hy, o.y, o.h, h) - cy), W, H, g: ['y', cy] }); }
  if (!opts.length) return { w, h, guides: [] };
  const { W, H, g } = opts.reduce((a, b) => b.d < a.d ? b : a), guides = [g];
  // The side that followed can only be drawn: its size is fixed by the proportion.
  const followed = g[0] === 'x' ? ['y', near(edge(hy, o.y, o.h, H), ys, .5)] : ['x', near(edge(hx, o.x, o.w, W), xs, .5)];
  if (followed[1] !== null) guides.push(followed);
  return { w: W, h: H, guides };
}

const axes = { x: ['x', 'w', 'y', 'h'], y: ['y', 'h', 'x', 'w'] };
const contains = (o, b) => o.x <= b.x && o.x + o.w >= b.x + b.w && o.y <= b.y && o.y + o.h >= b.y + b.h;
const cross = (a, b, c, cn) => Math.min(a[c] + a[cn], b[c] + b[cn]) - Math.max(a[c], b[c]);
const mid = (L, R, c, cn, page) => {
  if (!L || !R) { const o = L || R || page; return o[c] + o[cn] / 2; }
  const lo = Math.max(L[c], R[c]), hi = Math.min(L[c] + L[cn], R[c] + R[cn]);
  return hi > lo ? (lo + hi) / 2 : R[c] + R[cn] / 2;
};
// Counted others on axis k, their nearest neighbours either side of b, and the gaps between them.
function chain(b, others, page, k) {
  const [p, n, c, cn] = axes[k], m = b[p] + b[n] / 2;
  const list = others.filter(o => cross(o, b, c, cn) > 1 && !contains(o, b)).sort((a, z) => a[p] - z[p]);
  const L = list.filter(o => o[p] + o[n] / 2 < m).reduce((a, o) => !a || o[p] + o[n] > a[p] + a[n] ? o : a, null);
  const R = list.filter(o => o[p] + o[n] / 2 >= m).reduce((a, o) => !a || o[p] < a[p] ? o : a, null);
  const prev = L ? L[p] + L[n] : page[p], next = R ? R[p] : page[p] + page[n];
  const G = [];
  let far = null, fe = page[p];
  for (const o of [...list, null]) {
    const from = fe, to = o ? o[p] : page[p] + page[n];
    if (to - from > 1 && !(from === prev && to === next)) G.push({ axis: k, from, to, at: mid(far, o, c, cn, page) });
    if (o && o[p] + o[n] > fe) { fe = o[p] + o[n]; far = o; }
  }
  return { G, L, R, prev, next, n: list.length };
}
export function gapSpots(b, others, page) {
  const out = {};
  for (const k of ['x', 'y']) {
    const [p, n] = axes[k], bs = b[p], be = bs + b[n], { G, prev, next, n: cnt } = chain(b, others, page, k), sizes = [...new Set(G.map(g => g.to - g.from))];
    out[k] = {
      lead: sizes.map(g => prev + g),
      trail: sizes.map(g => next - g),
      mid: cnt > 0 && next - prev >= b[n] ? [(prev + next) / 2] : [],
      opp: { lead: next - be > 1 ? prev + next - be : null, trail: bs - prev > 1 ? next - bs + prev : null },
    };
  }
  return out;
}
// all: also return the gaps of b that match nothing, marked with off.
export function equalGaps(b, others, page, eps = .5, all = false) {
  const out = new Set();
  for (const k of ['x', 'y']) {
    const [p, n, c, cn] = axes[k], bs = b[p], be = bs + b[n], { G, L, R, prev, next } = chain(b, others, page, k), own = [], size = g => g.to - g.from;
    if (bs - prev > 1) own.push({ axis: k, from: prev, to: bs, at: mid(L, b, c, cn, page) });
    if (next - be > 1) own.push({ axis: k, from: be, to: next, at: mid(b, R, c, cn, page) });
    for (const g of own) {
      const eq = [g, ...own.filter(h => h !== g && Math.abs(size(h) - size(g)) <= eps), ...G.filter(h => Math.abs(size(h) - size(g)) <= eps)];
      if (eq.length > 1) eq.forEach(h => out.add(h)); else if (all) out.add({ ...g, off: true });
    }
  }
  return [...out];
}

// Half the width and height of the upright box around a layer, turned or not.
export const halves = l => { const a = (l.rot || 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); return [(l.w * c + l.h * s) / 2, (l.w * s + l.h * c) / 2]; };

// An arrow key moves a layer by d, but stops on the first line in cand that one of vals would pass. The next press leaves it again.
export function land(vals, cand, d) {
  for (const v of vals) for (const c of cand) if ((c - v) * Math.sign(d) > .001 && Math.abs(c - v) < Math.abs(d)) d = c - v;
  return d;
}

// Whether a layer really lies on slide i. One that only sticks out a few pixels into it, or touches it with a border, does not.
export function covers(l, i, W) {
  const [half] = halves(l), m = l.x + l.w / 2;
  return Math.min(m + half, (i + 1) * W) - Math.max(m - half, i * W) > W * .01;
}
