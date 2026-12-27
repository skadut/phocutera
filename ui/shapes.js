// Shape library. Every path is drawn in a 100 x 100 box and stretched to the layer.
const T = Math.PI * 2, f = n => +n.toFixed(2);
const poly = p => 'M' + p.map(([x, y]) => f(x) + ' ' + f(y)).join('L') + 'Z';
const ring = (n, r, a = -Math.PI / 2) => Array.from({ length: n }, (_, i) => [50 + r * Math.cos(a + T * i / n), 50 + r * Math.sin(a + T * i / n)]);
const star = (n, r) => poly(Array.from({ length: n * 2 }, (_, i) => { const q = i % 2 ? r : 50, a = -Math.PI / 2 + Math.PI * i / n; return [50 + q * Math.cos(a), 50 + q * Math.sin(a)]; }));
const petals = (n, w, r0 = 0) => Array.from({ length: n }, (_, i) => {
  const a = T * i / n - Math.PI / 2, p = (r, o) => f(50 + r * Math.cos(a) - o * Math.sin(a)) + ' ' + f(50 + r * Math.sin(a) + o * Math.cos(a));
  return `M${p(r0, 0)}Q${p(28, w)} ${p(50, 0)}Q${p(28, -w)} ${p(r0, 0)}Z`; }).join('');
const circ = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

export const SHAPES = {
  Basic: { square: 'M0 0H100V100H0Z', circle: circ(50, 50, 50), triangle: poly([[50, 0], [100, 100], [0, 100]]), diamond: poly([[50, 0], [100, 50], [50, 100], [0, 50]]),
    pentagon: poly(ring(5, 50)), hexagon: poly(ring(6, 50)), octagon: poly(ring(8, 50, Math.PI / 8)), half: 'M0 100A50 100 0 0 1 100 100Z', slant: poly([[30, 0], [100, 0], [70, 100], [0, 100]]), pill: 'M50 0A50 25 0 0 1 100 25V75A50 25 0 0 1 0 75V25A50 25 0 0 1 50 0Z' },
  Lines: { line: 'line', dashed: 'line', dotted: 'line', arrow: 'line', open: 'line', dot: 'line', gem: 'line' },
  Stars: { spark: star(4, 16), star5: star(5, 21), star6: star(6, 28), burst8: star(8, 34), seal: star(16, 43) },
  Hearts: { heart: 'M50 96C10 62 0 44 0 27C0 10 12 2 26 2C37 2 46 9 50 19C54 9 63 2 74 2C88 2 100 10 100 27C100 44 90 62 50 96Z', heartwide: 'M50 100C24 72 0 62 0 33C0 12 13 0 29 0C40 0 47 7 50 15C53 7 60 0 71 0C87 0 100 12 100 33C100 62 76 72 50 100Z', heartslim: 'M50 100C30 78 2 52 2 26C2 9 14 0 26 0C38 0 47 9 50 24C53 9 62 0 74 0C86 0 98 9 98 26C98 52 70 78 50 100Z' },
  Arrows: { chevron: 'M22 0H48L88 50L48 100H22L62 50Z', left: poly([[0, 50], [48, 0], [48, 26], [100, 26], [100, 74], [48, 74], [48, 100]]), turn: 'M0 100V56C0 32 16 20 38 20H58V0L100 34L58 68V48H38C30 48 26 52 26 60V100Z', double: 'M0 0H26L54 50L26 100H0L28 50ZM46 0H72L100 50L72 100H46L74 50Z', up: poly([[50, 0], [100, 48], [72, 48], [72, 100], [28, 100], [28, 48], [0, 48]]) },
  Callouts: { bubble: 'M50 4C78 4 100 20 100 42C100 64 78 80 50 80C44 80 38 79 33 78L14 98L17 71C6 64 0 54 0 42C0 20 22 4 50 4Z', box: 'M8 0H92Q100 0 100 8V68Q100 76 92 76H42L24 100V76H8Q0 76 0 68V8Q0 0 8 0Z', tag: 'M18 10H100V90H18V64L0 50L18 36Z', pin: 'M50 0C74 0 90 17 90 40C90 66 62 84 50 100C38 84 10 66 10 40C10 17 26 0 50 0ZM50 22A17 17 0 1 0 50 56A17 17 0 1 0 50 22Z', cloud: 'M24 82A22 22 0 0 1 16 40A24 24 0 0 1 48 16A24 24 0 0 1 84 38A22 22 0 0 1 80 82Z' },
  Banners: { flag: poly([[8, 0], [92, 0], [92, 80], [50, 100], [8, 80]]), ribbon: poly([[8, 0], [92, 0], [92, 100], [50, 80], [8, 100]]), sign: poly([[0, 0], [84, 0], [100, 50], [84, 100], [0, 100], [16, 50]]), plate: poly([[14, 0], [86, 0], [100, 50], [86, 100], [14, 100], [0, 50]]), bow: poly([[0, 0], [100, 0], [84, 50], [100, 100], [0, 100], [16, 50]]) },
  Flowers: { leaf4: petals(4, 26), leaf8: petals(8, 17), daisy: petals(12, 13), clover: circ(50, 26, 26) + circ(74, 50, 26) + circ(50, 74, 26) + circ(26, 50, 26), blob: 'M50 0C64 0 66 12 76 14C88 16 100 24 96 40C93 52 100 60 96 72C91 87 76 84 66 92C56 101 42 101 32 92C24 84 8 87 4 72C0 60 7 52 4 40C0 24 12 16 24 14C34 12 36 0 50 0Z' },
  Abstract: { domes: 'M0 48A50 48 0 0 1 100 48ZM0 100A50 48 0 0 1 100 100Z', arch: 'M0 100V50A50 50 0 0 1 100 50V100H70V50A20 20 0 0 0 30 50V100Z', leafpair: 'M0 0C30 0 50 22 50 50C50 22 70 0 100 0V50A50 50 0 0 1 0 50Z', steps: 'M0 0H100V34H67V67H34V100H0Z', window: 'M0 100V50A50 50 0 0 1 100 50V100Z', wave: 'M0 30C17 0 33 0 50 30S83 60 100 30V70C83 100 67 100 50 70S17 40 0 70Z', ringo: circ(50, 50, 50) + 'M50 22A28 28 0 1 1 50 78A28 28 0 1 1 50 22Z' },
};
export const PATH = Object.assign({}, ...Object.values(SHAPES));

export function shapePath(id, w, h) {
  const p = new Path2D(); p.addPath(new Path2D(PATH[id] === 'line' ? '' : PATH[id]), new DOMMatrix([w / 100, 0, 0, h / 100, 0, 0])); return p;
}
// Lines keep their thickness when stretched, so they are drawn, not scaled.
export function drawLine(c, id, w, h, t, color) {
  const y = h / 2, e = Math.max(t * 1.9, 6);
  c.save(); c.strokeStyle = c.fillStyle = color; c.lineWidth = t; c.lineCap = 'butt'; c.lineJoin = 'miter';
  if (id === 'dashed') c.setLineDash([t * 3, t * 1.6]); if (id === 'dotted') c.setLineDash([t, t]);
  const end = { arrow: w - e * 1.6, dot: w - e, gem: w - e, open: w - t }[id] ?? w;
  c.beginPath(); c.moveTo(0, y); c.lineTo(end, y); c.stroke(); c.setLineDash([]); c.beginPath();
  if (id === 'arrow') { c.moveTo(w, y); c.lineTo(w - e * 1.7, y - e); c.lineTo(w - e * 1.7, y + e); c.fill(); }
  if (id === 'open') { c.moveTo(w - e * 1.4, y - e * 1.4); c.lineTo(w - t * .7, y); c.lineTo(w - e * 1.4, y + e * 1.4); c.stroke(); }
  if (id === 'dot') { c.arc(w - e, y, e, 0, T); c.fill(); }
  if (id === 'gem') { c.moveTo(w - 2 * e, y); c.lineTo(w - e, y - e); c.lineTo(w, y); c.lineTo(w - e, y + e); c.fill(); }
  c.restore();
}
export const GRIDS = [
  [[0, 0, 1, .5], [0, .5, 1, .5]], [[0, 0, .5, 1], [.5, 0, .5, 1]], [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]],
  [[0, 0, 1, .6], [0, .6, .5, .4], [.5, .6, .5, .4]], [[0, 0, .6, 1], [.6, 0, .4, .5], [.6, .5, .4, .5]], [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]],
  [[0, 0, .5, .62], [.5, 0, .5, .38], [0, .62, .5, .38], [.5, .38, .5, .62]], Array.from({ length: 6 }, (_, i) => [i % 2 / 2, (i >> 1) / 3, .5, 1 / 3]), Array.from({ length: 9 }, (_, i) => [i % 3 / 3, (i / 3 | 0) / 3, 1 / 3, 1 / 3]),
];
