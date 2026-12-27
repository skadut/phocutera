// Tone and curve tables, ported from LightCraft (MIT or Apache 2.0) at c383cfd.
const GREY = 0.18, N = 1024, LUT_N = 4096;
const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const sample = f => Float32Array.from({ length: N }, (_, i) => f(i / (N - 1)));

// Lut1::eval: linear interpolation over a table on 0..1.
const lutAt = (v, x) => {
  const f = clamp01(x) * (N - 1), i = Math.min(Math.floor(f), N - 2), t = f - i;
  return v[i] * (1 - t) + v[i + 1] * t;
};

// MonotoneCurve (color/spline.rs): Fritsch-Carlson tangents, points sorted, x-duplicates dropped.
function spline(points) {
  const p = [];
  for (const q of [...points].sort((a, b) => a.x - b.x)) if (!p.length || Math.abs(q.x - p.at(-1).x) >= 1e-9) p.push(q);
  if (p.length < 2) return x => x;
  const xs = p.map(q => q.x), ys = p.map(q => q.y), n = p.length;
  const d = xs.slice(1).map((x, i) => (ys[i + 1] - ys[i]) / (x - xs[i]));
  const ms = ys.map((_, i) => i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { ms[i] = ms[i + 1] = 0; continue; }
    const a = ms[i] / d[i], b = ms[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); ms[i] = t * a * d[i]; ms[i + 1] = t * b * d[i]; }
  }
  return x => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (xs[i + 1] < x) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * ms[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * ms[i + 1];
  };
}

// curve_stage_model.rs WHITES: [negative, positive], each two bumps [a1, a2, a3, p0, p1, q0, q1].
const WHITES = [
  [[-8.677986e-02, 2.059910e-02, -1.475161e-03, 1.084063e+00, -7.146165e-02, 7.463740e-01, -1.101123e+00], [-6.097932e-02, 2.162057e-02, -1.096353e-02, 1.843174e+00, 7.765309e-01, -1.820367e-01, 2.624658e-01]],
  [[4.491106e-02, 2.338704e-01, -4.586305e-02, 9.656835e-01, -4.030916e-01, -1.003725e+00, 5.542276e-01], [1.938421e-02, -8.766121e-02, 1.285831e-01, 4.062532e+00, -2.298370e+00, 3.928699e+00, -2.151902e+00]],
];

const bump = (x, p, q) => {
  const peak = p / (p + q), u = Math.min(1, Math.max(1e-12, x)), v = Math.min(1, Math.max(1e-12, 1 - x));
  return Math.exp(p * Math.log(u / peak) + q * Math.log(v / (1 - peak)));
};

function response(fit, amount, x) {
  if (amount === 0) return 0;
  const t = Math.min(1, Math.abs(amount) / 100);
  return fit[amount < 0 ? 0 : 1].reduce((r, [a1, a2, a3, p0, p1, q0, q1]) => r + (a1 * t + a2 * t * t + a3 * t * t * t) * bump(x, Math.exp(p0 + p1 * t), Math.exp(q0 + q1 * t)), 0);
}

// curve_stage_model.rs REGIONS, the same way: shadows, darks, lights, highlights.
const REGIONS = [
  [[[-0.2304904, 0.5397332, -0.6521258, 0.5201966, -2.332761, 2.029401, 0.3919508], [0.02322669, -0.2558633, 0.1479527, 1.186677, 0.5075634, 2.511894, 0.3430482]], [[0.06250307, -0.00325325, 0.001768197, -0.5212752, -0.07111264, 2.31318, -0.1136211], [0.06286758, 0.02093856, 0.008466331, 1.30292, 0.1043781, 2.604516, 0.08384981]]],
  [[[0.212955, -1.408218, 2.309347, 0.4947582, -1.714892, 1.699307, -0.6420795], [-0.5249287, 1.634143, -2.399744, 0.07555377, -1.304895, 0.6002093, 0.2401095]], [[0.1031476, 0.03281627, 0.01671911, 0.5258136, 0.3590506, 0.9760341, 0.2054602], [0.06812073, 0.001988377, 0.005246361, -1.268885, 0.1303334, 0.3041567, -0.09264136]]],
  [[[-0.1891098, -0.02287609, 0.004896024, 1.011762, -0.07761107, 0.04262329, -0.09366133], [-0.01171421, -0.01146297, -0.0153102, 1.645838, 0.05732118, 1.456855, 0.1833067]], [[-0.1125586, 1.431238, -2.702337, 1.792564, -0.22464, 0.4144821, -0.6849247], [0.5280858, -1.775048, 2.77657, 0.9675963, 0.3076062, 0.5110037, -0.9632875]]],
  [[[-0.1081283, -0.03328262, -0.001114034, 1.725021, -0.04534782, 0.08818974, -0.008042736], [0.02358962, 0.009943229, 0.001375851, 2.617848, -0.04358847, 2.360366, -0.04425145]], [[-0.06006532, 0.4574089, -0.2733591, 2.232173, 0.5657972, 0.7143387, 0.9022714], [0.2802296, -0.7070198, 0.5853124, 2.094691, 0.5061273, 0.7808968, -1.635143]]],
];
// Lightroom's four tone sliders as curve points on top of the given ones, so the curve in the panel shows them and can be changed.
// ponytail: the regions were fitted for splits at 25, 50 and 75; other splits stretch them to match.
export function bakeCurve(points, amounts, splits = [.25, .5, .75]) {
  const at = [0, ...splits, 1].map((v, i, a) => i && i < 4 ? Math.max(a[i], .02 * i) : v), home = spline(at.map((x, i) => ({ x, y: i / 4 }))), after = points ? spline(points.map(([x, y]) => ({ x, y }))) : x => x; let last = 0;
  return Array.from({ length: 13 }, (_, i) => { const x = i / 12, y = after(clamp01(x + REGIONS.reduce((s, r, k) => s + response(r, amounts[k], home(x)), 0))); return [+x.toFixed(4), +(last = points ? y : Math.max(last, y)).toFixed(4)]; });
}

function whitesTable(amount) {
  const v = sample(x => clamp01(x + response(WHITES, amount, x)));
  for (let i = 1; i < N; i++) v[i] = Math.max(v[i], v[i - 1]); // keep tone order
  return v;
}

export function toneTables(s) {
  // ponytail: display_hdr(contrast, 0, blacks, 1) only. V28 keeps Whites out of the tone map and
  // the source is never raw, so the HDR lift, Whites branch and raw/camera curves are not ported.
  const c = s.light.contrast / 100, b = s.light.blacks / 100, neutral = c === 0 && b === 0, m = GREY ** (1 / 2.2);
  const tone = new Float32Array(LUT_N);
  for (let i = 0; i < LUT_N; i++) {
    const ev = -14 + 24 * i / (LUT_N - 1);
    let p = (GREY * 2 ** ev) ** (1 / 2.2);
    if (p <= 1) {
      p += c * 0.35 * (p - m) * (1 - (2 * p - 1) ** 2);
      p += b * 0.07 * (1 - smooth(0, 0.45, p)) * Math.min(p * 2, 1);
    }
    let o = Math.max(p, 0) ** 2.2;
    if (!neutral && o > 0.95) { const d = Math.min(o - 0.95, 0.1); o = 0.95 + d - d * d / 0.2; }
    tone[i] = clamp01(o);
  }
  const srgb = Float32Array.from({ length: LUT_N + 1 }, (_, i) => {
    const v = i / LUT_N;
    return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  });
  return { tone, chroma: new Float32Array(8).fill(1), srgb };
}

export function curveStage(s) {
  const c = s.curve, wh = s.light.whites;
  // ToneCurve::point_curve_is_identity: empty, or every point on the diagonal.
  const flat = pts => pts.every(q => Math.abs(q.x - q.y) < 1e-9);
  const master = !flat(c.master), chans = [c.red, c.green, c.blue].map(p => !flat(p));
  if (wh === 0 && !master && !chans.some(Boolean)) return null;
  // ponytail: point curves only. Tone regions of a preset arrive as points (bakeCurve). Refine Saturation (default 100) is not ported.
  const id = sample(x => x);
  let base = wh === 0 ? id : whitesTable(wh);
  if (master) { const m = sample(spline(c.master)); base = base.map(v => lutAt(m, v)); }
  const out = new Float32Array(4 * N);
  [c.red, c.green, c.blue].forEach((p, i) => out.set(chans[i] ? sample(spline(p)) : id, i * N));
  out.set(base, 3 * N);
  return out;
}
