// Mask stage, ported from LightCraft (MIT or Apache 2.0) at c383cfd: every mask becomes one plane of strengths.
import { gaussian, map, groups1, groups2 } from './stages.js';
const F = new Float32Array(1), U = new Uint32Array(F.buffer), f32 = v => { F[0] = v; return U[0]; }, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const OPS = { add: 1, subtract: 2, intersect: 3 }, CHUNK = 256;

function brush(strokes, w, h, long, top) { // 12-word stroke headers, then x, y and flow of every dab
  const list = strokes.flatMap(s => {
    const r = Math.max(.5, s.size * long), hard = r * (1 - clamp(s.feather / 100, 0, 1)), dabs = []; let last;
    for (const p of s.points) { const q = [p.x * w, p.y * h - top]; if (last) { const d = Math.hypot(q[0] - last[0], q[1] - last[1]); if (!(d > 1e-6)) continue; const n = Math.ceil(d / Math.max(r / 4, .5)); for (let k = 1; k < n; k++) dabs.push([last[0] + (q[0] - last[0]) * k / n, last[1] + (q[1] - last[1]) * k / n]); } dabs.push(q); last = q; }
    // A long painted stroke is cut into chunks with a box each, so a pixel skips the ones that are far away. Overlaps take the larger value, so the result is the same. Erasing multiplies, so it stays whole.
    const out = []; for (let i = 0; i < dabs.length; i += s.erase ? dabs.length : CHUNK) out.push({ r, hard, erase: s.erase, dabs: dabs.slice(i, s.erase ? undefined : i + CHUNK) }); return out;
  });
  const a = new Float32Array(12 * list.length + 3 * list.reduce((n, s) => n + s.dabs.length, 0)); let at = 12 * list.length;
  list.forEach(({ r, hard, erase, dabs }, i) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; const from = at; for (const [x, y] of dabs) { a[at++] = x; a[at++] = y; a[at++] = 1; b = [Math.min(b[0], x - r), Math.min(b[1], y - r), Math.max(b[2], x + r), Math.max(b[3], y + r)]; } a.set([from, dabs.length, r, hard, 1, +!!erase, ...b, 0, 1], 12 * i); });
  return [list.length, a];
}
function shape(s, w, h, ev, top) { // [kind, parameters, table]
  const L = Math.max(w, h), at = p => [p.x * w / L, p.y * h / L];
  if (s.kind === 'linear') { const a = at(s.start), b = at(s.end), d = [b[0] - a[0], b[1] - a[1]]; return [0, [...a, ...d, Math.max(d[0] ** 2 + d[1] ** 2, 1e-12)].map(f32)]; }
  if (s.kind === 'radial') { const t = -s.angle * Math.PI / 180; return [1, [...[...at(s.center), Math.cos(t), Math.sin(t), Math.max(s.rx, 1e-6), Math.max(s.ry, 1e-6), clamp(s.feather / 100, 0, 1)].map(f32), +!!s.invert]]; }
  if (s.kind === 'luminanceRange') return [2, [s.lo, s.hi, Math.max(s.lo_feather, 1e-3), Math.max(s.hi_feather, 1e-3), ev].map(f32)];
  if (s.kind === 'colorRange') return [3, [f32(.015 + .06 * clamp(s.refine / 100, 0, 1)), f32(2 ** ev), s.samples.length], Float32Array.from(s.samples.flat())];
  const [n, table] = brush(s.strokes, w, h, L, top); return [4, [n], table];
}
function followEdges(cx, guide, p, n, w, h, sigma, k) { // a guided filter: the mask takes over the outlines in the photo
  const m0 = cx.buffer(2 * n), m1 = cx.buffer(2 * n); map(cx, 'xguided_pre', n, [0], [guide, p, null], m0); map(cx, 'xguided_pre', n, [1], [guide, p, null], m1);
  const b0 = gaussian(cx, m0, w, h, 2, sigma), b1 = gaussian(cx, m1, w, h, 2, sigma), ab = cx.buffer(2 * n); map(cx, 'xguided_ab', n, [f32(.02)], [b0, b1, null], ab);
  const soft = gaussian(cx, ab, w, h, 2, sigma), q = cx.buffer(n); map(cx, 'xguided_apply', n, [1, f32(k)], [guide, soft, p], q); cx.free(m0, m1, b0, b1, ab, soft); return q;
}
// All planes in one buffer, then the blurred colour when a mask needs it. `full` and `top`: this is a band of a photo `full` rows high, starting at row `top`.
export function masks(cx, lin, logL, w, h, s, { chroma, full = h, top = 0 }) {
  const n = w * h, L = Math.max(w, full), ev = s.light.exposure, list = s.masks, alpha = cx.zeroed(n * list.length + (chroma ? 3 * n : 0)), plane = cx.buffer(n), place = [1 / L, 0, 0, 1 / L, 0, top / L].map(f32);
  if (chroma) cx.copyInto(chroma, alpha, n * list.length);
  list.forEach((m, i) => {
    m.components.forEach((c, j) => {
      const [kind, p, table] = shape(c.shape, w, full, ev, top), t = table?.length ? cx.upload(table) : null;
      cx.run('shape', [w, h, kind, +!!c.invert, ...place, ...p], [lin, logL, t, plane, alpha], groups2(w, h, [16, 16])); if (t) cx.free(t);
      cx.run('combine', [n, 0, i, j ? OPS[c.op] : 0], [null, null, null, plane, alpha], groups1(n));
    });
    if (m.refine > 0) { const k = clamp(m.refine / 100, 0, 1), a = cx.slice(alpha, i * n, n), q = followEdges(cx, logL, a, n, w, h, Math.max(1, Math.fround(.04 * L * k)), Math.sqrt(Math.fround(k))); cx.copyInto(q, alpha, i * n); cx.free(a, q); }
    cx.run('finalize', [n, 0, i, +!!m.invert, f32((m.adjust.amount ?? 100) / 100)], [null, null, null, plane, alpha], groups1(n));
  });
  cx.free(plane); return alpha;
}
