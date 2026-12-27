// Local colour masks. Positions are shares of the photo's width and height, radii are shares of its long edge.
export const KINDS = { brush: 'Brush', linear: 'Linear gradient', radial: 'Radial gradient', tone: 'Brightness range', colour: 'Colour range' };
export const ADJ = [['temp', 'Temperature'], ['tint', 'Tint'], ['exposure', 'Exposure', -4, 4, .05], ['contrast', 'Contrast'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['whites', 'Whites'], ['blacks', 'Blacks'], ['saturation', 'Saturation'], ['hue', 'Hue'], ['texture', 'Texture'], ['clarity', 'Clarity'], ['dehaze', 'Dehaze'], ['sharpness', 'Sharpness'], ['noise', 'Reduce noise', 0, 100]];
const SHAPE = { brush: () => ({ strokes: [] }), linear: () => ({ a: [.5, .1], b: [.5, .6] }), radial: () => ({ c: [.5, .5], rx: .22, ry: .22, angle: 0, feather: 50 }), tone: () => ({ lo: 60, hi: 100, soft: 15 }), colour: () => ({ rgb: [], range: 50 }) };
export const newMask = (kind, have = []) => ({ id: Math.max(0, ...have.map(m => m.id)) + 1, kind, on: true, invert: false, amount: 100, edge: 0, adj: {}, ...SHAPE[kind]() });
export const adjusted = m => Object.values(m.adj).some(v => v);
const filled = m => m.kind === 'brush' ? m.strokes.some(s => !s.erase) : m.kind === 'colour' ? m.rgb.length > 0 : true;
export const active = m => m.on && m.amount > 0 && adjusted(m) && filled(m);

/* ---------- to LightCraft ---------- */
const lin = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4, mul = (M, v) => M.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const P3_2020 = [[.753833, .198597, .04757], [.045744, .941777, .012479], [-.00121, .017602, .983609]], XYZ = [[.636958, .144617, .168881], [.2627, .677998, .059302], [0, .028073, 1.060985]];
const LMS = [[.8189330101, .3618667424, -.1288597137], [.0329845436, .9293118715, .0361456387], [.0482003018, .2643662691, .633851707]], LAB = [[.2104542553, .793617785, -.0040720468], [1.9779984951, -2.428592205, .4505937099], [.0259040371, .7827717662, -.808675766]];
// The engine compares colours in OkLab after exposure and v / (1 + v). Samples are 8-bit Display P3.
export const labOf = (rgb, exposure = 0) => mul(LAB, mul(LMS, mul(XYZ, mul(P3_2020, rgb.map(v => lin(v / 255))).map(v => { v = Math.max(0, v * 2 ** exposure); return v / (1 + v); }))).map(Math.cbrt));
// The engine measures brightness in stops, -8 to +4 mapped to 0..1. The sliders are 0..100 as seen on screen.
const stops = s => s <= 0 ? 0 : s >= 100 ? 1 : Math.min(1, Math.max(0, (Math.log2(lin(s / 100)) + 8) / 12));
const pt = ([x, y]) => ({ x, y });
const SHAPES = {
  brush: m => ({ kind: 'brush', strokes: m.strokes.map(s => { const points = []; for (let i = 0; i < s.pts.length; i += 2) points.push(pt([s.pts[i], s.pts[i + 1]])); return { points, size: s.size, feather: s.feather, erase: !!s.erase }; }) }),
  linear: m => ({ kind: 'linear', start: pt(m.a), end: pt(m.b) }),
  radial: m => ({ kind: 'radial', center: pt(m.c), rx: m.rx, ry: m.ry, angle: m.angle, feather: m.feather, invert: false }),
  tone: m => { const lo = Math.min(m.lo, m.hi), hi = Math.max(m.lo, m.hi), a = stops(lo), b = stops(hi); return { kind: 'luminanceRange', lo: a, hi: b, lo_feather: a - stops(lo - m.soft), hi_feather: Math.max(0, stops(hi + m.soft) - b) }; },
  colour: (m, ev) => ({ kind: 'colorRange', samples: m.rgb.map(c => labOf(c, ev)), refine: m.range }),
};
// `tint`: id of a mask to show in red instead of applying its changes.
export const toMasks = (list = [], exposure = 0, tint) => list.filter(m => m.id === tint ? filled(m) : active(m)).map(m => ({ id: m.id, name: KINDS[m.kind], visible: true, invert: m.invert, refine: m.edge, on_photo: true,
  components: [{ op: 'add', invert: false, shape: SHAPES[m.kind](m, exposure) }], adjust: m.id === tint ? { saturation: -100, color_hue: 15, color_sat: 100, exposure: 1, amount: 100 } : { ...m.adj, amount: m.amount } }));

/* ---------- editing on the canvas, in photo pixels of a w x h photo ---------- */
const axis = (m, k) => { const a = m.angle * Math.PI / 180; return k === 'rx' ? [Math.cos(a), Math.sin(a)] : [-Math.sin(a), Math.cos(a)]; };
export function handles(m, w, h) {
  const at = p => [p[0] * w, p[1] * h], L = Math.max(w, h); if (m.kind === 'linear') return { a: at(m.a), b: at(m.b) }; if (m.kind !== 'radial') return {};
  const c = at(m.c), o = {}; for (const k of ['rx', 'ry']) { const d = axis(m, k); o[k] = [c[0] + d[0] * m[k] * L, c[1] + d[1] * m[k] * L]; } return o;
}
export function lines(m, w, h) {
  const at = p => [p[0] * w, p[1] * h], L = Math.max(w, h);
  if (m.kind === 'linear') { const a = at(m.a), b = at(m.b), n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, d = [-(b[1] - a[1]) / n * L, (b[0] - a[0]) / n * L]; return [a, b].map(q => [[q[0] - d[0], q[1] - d[1]], [q[0] + d[0], q[1] + d[1]]]); }
  if (m.kind !== 'radial') return []; const c = at(m.c), u = axis(m, 'rx'), v = axis(m, 'ry');
  return [Array.from({ length: 65 }, (_, i) => { const t = i / 32 * Math.PI, x = Math.cos(t) * m.rx * L, y = Math.sin(t) * m.ry * L; return [c[0] + u[0] * x + v[0] * y, c[1] + u[1] * x + v[1] * y]; })];
}
export function move(m, k, from, to, w, h, was) { // k: a handle, or null for the whole mask; was: the mask when the drag began
  const dx = (to[0] - from[0]) / w, dy = (to[1] - from[1]) / h, by = p => [p[0] + dx, p[1] + dy];
  if (k === 'rx' || k === 'ry') { const d = axis(m, k); m[k] = Math.min(2, Math.max(.01, Math.abs((to[0] - m.c[0] * w) * d[0] + (to[1] - m.c[1] * h) * d[1]) / Math.max(w, h))); }
  else if (k) m[k] = by(was[k]); else for (const q of ['a', 'b', 'c']) if (was[q]) m[q] = by(was[q]);
}
