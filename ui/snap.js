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
