// White balance, colour mixer and grading tables, ported from LightCraft (MIT or Apache 2.0) at c383cfd.

const PI = Math.PI;
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const BAND_NAMES = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];
const WHEEL_NAMES = ['shadows', 'midtones', 'highlights', 'global'];

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// Rust f64::round: halves go away from zero.
const roundAway = x => Math.sign(x) * Math.round(Math.abs(x)) || 0;

// 3x3 matrices are flat and row-major.
const mul = (a, b) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j]));
const apply = (m, v) => [0, 1, 2].map(i => m[3 * i] * v[0] + m[3 * i + 1] * v[1] + m[3 * i + 2] * v[2]);
function inv([a, b, c, d, e, f, g, h, i]) {
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!(Math.abs(det) > 1e-12)) return null;
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map(v => v / det);
}

// CIE xy (Y = 1) to XYZ, and XYZ to xy; null where craft_color_transform::Xy gives None.
const xyzOf = ([x, y]) => {
  if (!(y > 0)) return null;
  const v = [x / y, 1, (1 - x - y) / y];
  return v.every(Number.isFinite) ? v : null;
};
const xyOf = ([x, y, z]) => {
  const s = x + y + z;
  return Number.isFinite(s) && s > 0 ? [x / s, y / s] : null;
};

// craft_color_transform RgbSpace::to_xyz: primaries and white as xy pairs, normalised so the white maps to Y = 1.
function spaceToXyz(prims, white) {
  const [r, g, b] = [0, 2, 4].map(k => xyzOf(prims.slice(k, k + 2)));
  const m = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]];
  const s = apply(inv(m), xyzOf(white));
  return m.map((v, k) => v * s[k % 3]);
}

const D65 = [0.3127, 0.329];
const REC2020_TO_XYZ = spaceToXyz([0.708, 0.292, 0.17, 0.797, 0.131, 0.046], D65);
const XYZ_TO_REC2020 = inv(REC2020_TO_XYZ);
const SRGB_TO_REC2020 = mul(XYZ_TO_REC2020, spaceToXyz([0.64, 0.33, 0.3, 0.6, 0.15, 0.06], D65));

// Bradford cone matrix; OkLab of Rec.2020 is the Ottosson matrices after XYZ (the white is D65, so no adaptation).
const BRADFORD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
const XYZ_TO_LMS = [0.8189330101, 0.3618667424, -0.1288597137, 0.0329845436, 0.9293118715, 0.0361456387, 0.0482003018, 0.2643662691, 0.6338517070];
const LMS_TO_LAB = [0.2104542553, 0.7936177850, -0.0040720468, 1.9779984951, -2.4285922050, 0.4505937099, 0.0259040371, 0.7827717662, -0.8086757660];
const REC2020_TO_LMS = mul(XYZ_TO_LMS, REC2020_TO_XYZ);

// craft_color_transform::bradford: identity when a white is unusable.
function bradford(src, dst) {
  if (src[0] === dst[0] && src[1] === dst[1]) return ID;
  const s = xyzOf(src), d = xyzOf(dst);
  if (!s || !d) return ID;
  const ps = apply(BRADFORD, s), pd = apply(BRADFORD, d);
  if (![...ps, ...pd].every(v => Number.isFinite(v) && v > 0)) return ID;
  const m = mul(inv(BRADFORD), mul([pd[0] / ps[0], 0, 0, 0, pd[1] / ps[1], 0, 0, 0, pd[2] / ps[2]], BRADFORD));
  return m.every(Number.isFinite) ? m : ID;
}

// cct::wb_matrix for linear Rec.2020: makes a scene lit by white `src` look lit by D65.
const wbMatrix = src => mul(mul(XYZ_TO_REC2020, bradford(src, D65)), REC2020_TO_XYZ);

// Planckian locus: Kim et al. cubic, extended linearly in mired outside 1667 K to 25000 K.
const TINT_SCALE = 3000;
function kimXy(t) {
  t = clamp(t, 1667, 25000);
  const t2 = t * t, t3 = t2 * t;
  const x = t <= 4000
    ? -0.2661239e9 / t3 - 0.2343589e6 / t2 + 0.8776956e3 / t + 0.179910
    : -3.0258469e9 / t3 + 2.1070379e6 / t2 + 0.2226347e3 / t + 0.240390;
  const x2 = x * x, x3 = x2 * x;
  const y = t <= 2222
    ? -1.1063814 * x3 - 1.34811020 * x2 + 2.18555832 * x - 0.20219683
    : t <= 4000
      ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
      : 3.0817580 * x3 - 5.87338670 * x2 + 3.75112997 * x - 0.37001483;
  return [x, y];
}
const xyToUv = ([x, y]) => { const d = -2 * x + 12 * y + 3; return [4 * x / d, 6 * y / d]; };
const uvToXy = (u, v) => { const d = 2 * u - 8 * v + 4; return [3 * u / d, 2 * v / d]; };
function locusUv(t) {
  if (t >= 1667 && t <= 25000) return xyToUv(kimXy(t));
  const [a, b] = t < 1667 ? [1667, 1717] : [24500, 25000];
  const [ua, va] = xyToUv(kimXy(a)), [ub, vb] = xyToUv(kimXy(b));
  const s = (1e6 / t - 1e6 / a) / (1e6 / b - 1e6 / a);
  return [ua + (ub - ua) * s, va + (vb - va) * s];
}
function locusNormal(t) {
  const m = 1e6 / t;
  const [u0, v0] = locusUv(1e6 / (m + 1)), [u1, v1] = locusUv(1e6 / Math.max(m - 1, 1));
  const du = u1 - u0, dv = v1 - v0, l = Math.max(Math.hypot(du, dv), 1e-12);
  const nx = -dv / l, ny = du / l;
  return ny < 0 ? [-nx, -ny] : [nx, ny];
}
function tempTintToXy(t, tint) {
  t = Number.isNaN(t) ? 6500 : clamp(t, 1000, 100000);
  tint = Number.isFinite(tint) ? tint : 0;
  const [u, v] = locusUv(t), [nu, nv] = locusNormal(t), duv = tint / TINT_SCALE;
  return uvToXy(u + nu * duv, v + nv * duv);
}
// Nearest locus point in mired (199-point grid, then golden section) and the signed tint.
function xyToTempTint(p) {
  const [u, v] = xyToUv(p);
  if (!(Number.isFinite(u) && Number.isFinite(v))) return [6500, 0];
  const dist = ([lu, lv]) => (u - lu) ** 2 + (v - lv) ** 2;
  const LO = 10, STEP = 5;
  let best = 0, bestD = Infinity;
  for (let i = 0; i < 199; i++) {
    const d = dist(locusUv(1e6 / (LO + i * STEP)));
    if (d < bestD) { bestD = d; best = i; }
  }
  const m0 = LO + best * STEP;
  let a = Math.max(m0 - STEP, LO), b = Math.min(m0 + STEP, 1000);
  const g = 0.61803398875;
  for (let k = 0; k < 60; k++) {
    const c = b - g * (b - a), d = a + g * (b - a);
    if (dist(locusUv(1e6 / c)) < dist(locusUv(1e6 / d))) b = d; else a = c;
  }
  const t = 1e6 / ((a + b) / 2);
  const [lu, lv] = locusUv(t), [nu, nv] = locusNormal(t);
  return [t, ((u - lu) * nu + (v - lv) * nv) * TINT_SCALE];
}

// craft_develop bounded_wb_white: keeps each cone response at least 5% of D65's (or of the locus white's, if lower).
function boundedWhite(white, T) {
  const xyz = xyzOf(white), anchor = xyzOf(tempTintToXy(T, 0)), ref = xyzOf(D65);
  if (!xyz || !anchor || !ref) return D65;
  const req = apply(BRADFORD, xyz), base = apply(BRADFORD, anchor), refc = apply(BRADFORD, ref);
  if (base.some(v => !Number.isFinite(v) || v <= 0) || req.some(v => !Number.isFinite(v))) return D65;
  let share = 1;
  for (let i = 0; i < 3; i++) {
    const floor = Math.min(refc[i] * 0.05, base[i]);
    if (req[i] < floor) share = Math.min(share, (base[i] - floor) / (base[i] - req[i]));
  }
  if (share === 1) return white;
  return xyOf(anchor.map((a, i) => a + share * (xyz[i] - a))) ?? D65;
}

// The smooth-tint white balance matrix (process 26 on) from source white `white` at temperature T.
const adapt = (white, T) => wbMatrix(boundedWhite(white, T));

// White balance matrix (linear Rec.2020, row-major 9 numbers), or null when the as-shot white is kept.
// Non-raw sources: as-shot is 6500 K / 0; every mode but asShot reads wb.temp / wb.tint.
export function whiteBalance(s) {
  const wb = s.wb ?? {};
  const asShot = (wb.mode ?? 'asShot') === 'asShot';
  const t = asShot ? 6500 : (wb.temp ?? 6500), tint = asShot ? 0 : (wb.tint ?? 0);
  if (Math.abs(t - 6500) < 1e-6 && Math.abs(tint) < 1e-6) return null;
  const m = mul(adapt(tempTintToXy(t, tint), t), inv(adapt(tempTintToXy(6500, 0), 6500)) ?? ID);
  // normalise so neutral luminance is kept
  const g = apply(m, [1, 1, 1]);
  const y = g[0] * 0.2627 + g[1] * 0.678 + g[2] * 0.0593;
  return m.map(v => v / y);
}

const isBw = s => {
  const id = s.profile?.id ?? '';
  return s.treatment === 'bw' || id === 'lc.mono' || id.startsWith('lc.bw.');
};

// auto_wb for a non-raw source with default info (as-shot 6500 K / 0). Takes the pixels as given: no
// proxy resample, since there are no dimensions to resample from (pass a small copy).
export function autoWhite(rgb) {
  const acc = [0, 0, 0];
  let wsum = 0;
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const c = [rgb[i], rgb[i + 1], rgb[i + 2]];
    const y = c[0] * 0.2627 + c[1] * 0.678 + c[2] * 0.0593;
    if (!(y >= 0.01 && y <= 2)) continue;
    const mx = Math.max(...c), mn = Math.min(...c);
    const chroma = (mx - mn) / (mx + 1e-6);
    const w = (1 - chroma) ** 2 * (1 - Math.min(1, Math.abs(Math.log2(y) + 2.5) / 4));
    for (let k = 0; k < 3; k++) acc[k] += c[k] * w;
    wsum += w;
  }
  if (!(wsum > 0)) return { temp: 6500, tint: 0 };
  const avg = acc.map(v => v / wsum);
  const seen = xyOf(apply(bradford(D65, tempTintToXy(6500, 0)), apply(REC2020_TO_XYZ, avg)));
  if (!seen) return { temp: 6500, tint: 0 };
  const [t, tint] = xyToTempTint(seen);
  return { temp: roundAway(clamp(t, 2000, 50000)), tint: roundAway(clamp(tint, -150, 150)) };
}

// ColorOps::new (pipeline) for V28: vibrance, saturation, the 8 mixer bands (hue, sat, lum) as the craft ops hold them.
export function colourOps(s) {
  const bands = BAND_NAMES.map(n => ({ hue: 0, sat: 0, lum: 0, ...s.mixer?.[n] }));
  const bw = isBw(s);
  const vibrance = (s.color?.vibrance ?? 0) / 100, saturation = (s.color?.saturation ?? 0) / 100;
  return {
    identity: vibrance === 0 && saturation === 0 && !bw && gradingNeutral(s),
    vibrance,
    saturation,
    hue: bands.map(b => b.hue / 100 * 0.5),
    sat: bands.map(b => b.sat / 100),
    lum: bands.map(b => b.lum / 100 * 0.18),
    bw,
  };
}

// Colour mixer model (mixer_stage_model.rs): per band centre and log widths; per slider kind and output, gains and
// chroma/lightness dependence; per band, kind and output, amplitudes.
const MIX_REF_CHROMA = [0.09, 0.05], MIX_REF_LIGHT = [0.75, 0.15];
const MIX_BANDS = [[1.056355e+01, 2.142675e+00, 2.882902e+00], [5.235518e+01, 2.955835e+00, 2.924987e+00], [9.557576e+01, 2.870749e+00, 2.863375e+00], [1.376844e+02, 2.921264e+00, 2.829833e+00], [1.765499e+02, 2.695884e+00, 3.410620e+00], [2.508539e+02, 3.546682e+00, 3.470813e+00], [3.203744e+02, 3.494201e+00, 2.515159e+00], [3.506300e+02, 2.465887e+00, 2.192506e+00]];
const MIX_KINDS = [
    [[-4.323290e+01, 1.140123e+01, -1.971998e+00, 3.579899e+01, -3.396945e+00, 1.139293e-01, 3.039906e-03, -1.299506e-02], [1.632521e-01, 1.817798e-01, -1.448031e-01, -2.445462e-01, 1.451632e-01, 3.425786e-03, -4.306765e-02, 2.213804e-02], [1.531619e-02, 1.438906e-02, -1.266002e-02, -1.390940e-02, 1.278640e-02, -4.338112e-03, 3.129566e-01, 2.375574e-02]],
    [[3.273785e+00, -1.244630e+00, 4.423037e-01, -1.170054e+00, -2.740789e-01, 3.109724e-01, 1.016000e-01, -4.698930e-02], [-9.942227e-01, 8.075213e-02, -1.624837e-02, 4.043782e-01, 8.378880e-02, 7.812639e-02, -4.461127e-02, 2.679039e-02], [3.407854e-02, -7.774084e-03, 1.181682e-03, -2.030212e-02, -4.497270e-03, -3.568729e-03, 3.405041e-01, 6.932380e-02]],
    [[1.668229e+00, 2.247261e+00, -2.874728e+00, -1.670834e+00, 9.233549e-01, -1.132851e-01, 2.303680e-01, 2.692762e-01], [2.692747e-01, 8.645293e-01, -6.701797e-01, -4.049544e-01, 1.613264e-01, -3.954560e-02, 3.810795e-01, 7.054621e-01], [-1.357489e-01, -6.734327e-02, 1.574065e-04, 1.379849e-01, -4.921972e-02, 9.846145e-03, 2.549411e-01, 1.667821e-01]],
];
const MIX_AMPS = [
    [[7.783745e-01, 1.463725e+00, -1.045525e+00], [-1.586499e+00, 9.551631e-01, 7.593528e-01], [1.374411e+00, 5.434142e-01, 1.060449e+00]],
    [[1.204791e+00, 2.029242e+00, -3.439860e+00], [-3.753353e+00, 9.458131e-01, 1.418248e-01], [1.840221e+00, 4.050216e-01, 1.224534e+00]],
    [[1.138206e+00, -7.413565e-01, -1.493105e+00], [-1.771401e+00, 9.581541e-01, -6.985713e-01], [4.703549e-01, 4.010265e-01, 1.161590e+00]],
    [[1.035375e+00, -1.813417e+00, 1.526335e+00], [3.710304e-01, 1.051789e+00, -2.632189e-01], [-3.499853e-01, 6.077505e-01, 1.123950e+00]],
    [[1.157134e+00, 1.099041e+00, 1.051931e+00], [2.990588e-01, 1.028351e+00, 3.761758e-01], [-7.947505e-01, 1.878065e+00, 8.466702e-01]],
    [[2.147215e+00, 1.369851e+00, 3.388000e+00], [3.167160e+00, 1.241693e+00, 2.524865e+00], [-5.042469e+00, 2.143033e+00, 1.455712e+00]],
    [[1.409940e+00, -1.366548e+00, -1.691332e+00], [-5.005204e-02, 1.027433e+00, 1.797208e+00], [-1.925561e-01, 1.178752e+00, 1.173833e+00]],
    [[6.165394e-01, -9.364707e-02, -3.676874e-01], [-1.062197e-01, 1.043411e+00, 8.290845e-01], [5.187354e-02, 8.899672e-01, 1.035930e+00]],
];
// Table layout (mixer_stage.rs): chroma levels per lightness level, lightness levels, 72 hue bins per row of 9 rows.
const MIX_CHROMA = [[0.07, 0.13, 0.19], [0.045, 0.09, 0.14], [0.025, 0.05, 0.09]];
const MIX_LIGHT = [0.55, 0.78, 0.92];

function bandWeight(band, h) {
  const [centre, left, right] = MIX_BANDS[band];
  const d = ((h - centre + 180) % 360 + 360) % 360 - 180;
  const z = d / Math.exp(d < 0 ? left : right);
  return Math.exp(-0.5 * z * z);
}

// Fitted response of slider `slider` (band * 3 + kind; kind 0 hue, 1 sat, 2 lum) at amount t (-1..1), chroma c,
// lightness l, hue h (degrees), for output `out` (0 hue shift in degrees, 1 chroma factor change, 2 lightness change).
function mixResponse(slider, out, t, c, l, h) {
  const band = Math.floor(slider / 3), kind = slider % 3;
  const [g1, g2, g3, g4, g5, g6, ac, al] = MIX_KINDS[kind][out];
  const amp = MIX_AMPS[band][kind][out];
  const at = Math.abs(t), dc = (c - MIX_REF_CHROMA[0]) / MIX_REF_CHROMA[1], dl = (l - MIX_REF_LIGHT[0]) / MIX_REF_LIGHT[1];
  const gain = t < 0 ? g1 * at + g2 * at * at + g3 * at * at * at : g4 * at + g5 * at * at + g6 * at * at * at;
  return amp * gain * bandWeight(band, h) * Math.exp(ac * dc + al * dl);
}

// Combined mixer table for V18+ (V28 here): 9 chroma keys, 3 lightness keys, then 9 rows x 3 outputs x 72 bins.
// Null when the mixer is neutral, or in black and white.
export function mixerStage(s) {
  if (isBw(s)) return null;
  const active = [];
  BAND_NAMES.forEach((n, band) => ['hue', 'sat', 'lum'].forEach((k, kind) => {
    const v = s.mixer?.[n]?.[k] ?? 0;
    if (v !== 0) active.push([band * 3 + kind, clamp(v / 100, -1, 1)]);
  }));
  if (!active.length) return null;
  const out = new Float32Array(12 + 9 * 3 * 72);
  out.set(MIX_CHROMA.flat());
  out.set(MIX_LIGHT, 9);
  for (let row = 0; row < 9; row++) {
    const li = Math.floor(row / 3), ci = row % 3, l = MIX_LIGHT[li], c = MIX_CHROMA[li][ci];
    for (let o = 0; o < 3; o++) {
      for (let bin = 0; bin < 72; bin++) {
        // hue shifts add, chroma factors multiply, lightness changes add
        let acc = o === 1 ? 1 : 0;
        for (const [sl, t] of active) {
          const r = mixResponse(sl, o, t, c, l, bin * 5);
          if (o === 0) acc += r * PI / 180;
          else if (o === 1) acc *= Math.max(1 + r, 0);
          else acc += r;
        }
        out[12 + (row * 3 + o) * 72 + bin] = acc;
      }
    }
  }
  return out;
}

// Colour grading model (grading_stage_model.rs). Wheels: shadows, midtones, highlights, global.
const GRAD_TINT_ANGLE = [4.537397e-01, 4.685374e-02, 3.516632e-02, -2.941264e-01, -6.525125e-02, -2.285195e-02, -5.390789e-03, 2.384883e-02, -3.397357e-02];
const GRAD_TINT_SIZE = [9.016546e+00, -2.308289e-02, -1.193683e-02, 5.711376e-02, -2.991360e-01, 2.256077e-02, -1.541201e-02, 4.477781e-02, 5.903262e-02];
const GRAD_WHEEL_SIZE = [-1.122302e+01, -1.114375e+01, -1.127223e+01, -1.113500e+01];
const GRAD_WHEEL_SAT = [[-5.099721e-01, -3.733126e-01], [-5.285381e-03, -3.145074e-03], [-1.233650e-01, -9.725189e-02], [-1.128777e-02, -6.350617e-03]];
const GRAD_SHARE = [
    [5.727402e-01, 1.796601e-01, 2.844851e-01, -2.035986e-01, -2.285662e-01, -4.321244e-01, -5.602665e-01, 1.568028e+00, -2.424290e-01, -3.241123e-01, 6.053978e-01, -1.695886e+00, 1.969183e+00, 2.848613e-01, 2.521213e-01, 4.019223e-01, -5.052266e-03, 1.105097e+00, -5.266974e-01, 4.437433e-01, 1.749971e+00, -8.663990e-01, -1.420143e-01, 1.269084e-01, -4.439682e-01, 2.451509e+00, -1.520918e+00, -1.678961e+00, 1.398612e+00, -2.388321e-01],
    [5.147531e-01, -1.249462e-01, -8.910247e-01, 1.684162e-01, -2.229180e-01, 2.100216e+00, -2.969117e-01, 1.688835e-01, 2.983615e-02, -5.530777e-01, 1.753003e+00, -2.956195e-01, 6.032166e-01, 1.072575e+00, -1.061905e-01, 5.090626e-01, 1.089723e-01, 9.146510e-01, -1.904599e-01, -2.414139e-01, 1.523251e+00, -5.576709e-01, 2.254867e-01, -5.251367e-01, 4.181351e-01, 9.500922e-01, -5.285901e-01, 3.261999e-01, 4.481717e-01, 7.667991e-02],
    [-3.429880e-01, 2.072252e-03, 5.462619e-01, -4.017026e-02, -1.844514e-01, 2.507969e+00, -2.002773e+00, -2.033001e+00, -3.134357e-01, -7.954968e-01, 1.761763e+00, -2.033995e+00, -1.717121e+00, 1.173802e+00, -4.993600e-01, 1.111279e+00, 7.601260e-01, 8.073856e-01, 8.132208e-01, 3.199555e-01, 1.597379e+00, -8.727681e-01, 4.703415e-01, -5.751525e-01, -3.463468e-01, 1.260884e-01, -1.566368e-01, 4.284988e-01, 1.729485e-01, -1.623375e-01],
    [1.000379e+00, -5.600347e-10, -1.412064e-10, -1.279783e+02, 7.097896e+01, 3.170903e-01, -4.148178e-09, -2.497543e-08, -2.456334e+01, -6.616531e+01, -1.259770e-01, -3.764265e-09, -8.380342e-09, -2.805683e+01, 6.243955e+00, 1.928859e-01, 2.365470e-10, 2.691471e-08, 3.856527e+00, -4.947252e+00, 7.187187e-01, 3.656593e-08, 1.100689e-06, -4.644110e+01, 1.973927e+01, 3.282210e+00, 3.513006e-08, 9.391124e-07, -9.284069e+01, -9.615467e+01],
];
const GRAD_LUM = [
    [1.317930e-01, -9.660312e-02, 2.384303e-01, -7.957007e-01, 1.751565e+00, -1.253591e+00, -7.438407e-02, 1.856952e-01, 5.387669e+00, -4.716013e+00, 5.282639e+00, -3.222175e+00, 2.402675e-01, -1.409104e-01, 5.609386e-01, 1.938077e-01, 3.763936e+00, 1.097849e-01, 1.391984e-01, -1.854798e-02, -1.881605e-01, -3.710358e-01, 1.455610e+00, -1.538185e-01],
    [3.394504e-02, -6.074374e-03, 2.140452e+00, 1.407142e-01, 1.823146e+00, 1.595518e-01, 4.265653e-02, 8.080533e-03, 1.650195e+00, 4.501870e-02, 1.039394e+00, 3.850345e-03, 4.204713e-02, -6.589058e-03, 1.645483e+00, -1.255438e-01, 1.031704e+00, -5.808203e-02, 3.448076e-02, 7.553287e-03, 2.150151e+00, -3.481531e-02, 1.827579e+00, -3.995998e-02],
    [3.711674e-02, -1.485479e-02, 2.734528e+00, 8.404184e-02, 8.434023e-01, 1.167529e-01, 9.407997e-02, -2.112981e-03, 1.245802e+00, -3.251068e-02, -5.239417e+00, -4.203818e-01, 8.289980e-03, 6.834684e-04, 2.423068e+00, 8.895512e-04, 2.537429e+00, -2.344666e-02, 7.604731e-02, 7.278265e-03, 2.015782e+00, 7.895969e-02, 2.639166e-01, 6.995097e-02],
    [1.759469e-02, -4.413933e-04, 1.056872e+00, -3.032456e-01, 3.439023e+00, -4.108334e-01, 7.496469e-02, 2.163202e-03, 3.727577e-01, 4.360411e-02, -1.068520e-01, -1.071032e-01, 1.765972e-02, 1.011221e-03, 7.901337e-01, 1.540931e-01, 3.231144e+00, 2.850728e-01, 7.502087e-02, 1.785074e-03, 3.835838e-01, -4.661289e-02, -1.037254e-01, 9.842938e-02],
];
const GRAD_DAMPING = [[-8.600308e-02, -2.343227e-01, -2.969460e-02, 2.451045e-02], [-6.245100e-02, -1.852009e-02, 1.932367e-02, -1.237717e+00], [-9.249844e-02, -4.322517e-02, 2.915900e-02, 2.210430e-01], [-7.574510e-02, -4.579070e-02, -6.333758e-03, 8.455495e-02]];
const GRID = 65;
const GRAD_CHROMA = [0.04, 0.08, 0.12];

// Colour grading is neutral when no wheel has saturation or luminance (its hue alone does nothing).
function gradingNeutral(s) {
  const g = s.grading ?? {};
  return WHEEL_NAMES.every(n => (g[n]?.sat ?? 0) === 0 && (g[n]?.lum ?? 0) === 0);
}

// c0 + sum_k c[2k-1] cos(k h) + c[2k] sin(k h)
function fourier(c, h) {
  let r = c[0];
  for (let k = 1; 2 * k < c.length; k++) r += c[2 * k - 1] * Math.cos(k * h) + c[2 * k] * Math.sin(k * h);
  return r;
}

// Gaussian-like bump of peak 1 at p / (p + q), with x and 1 - x held at 1e-12 or more.
function bump(x, p, q) {
  const peak = p / (p + q), u = clamp(x, 1e-12, 1), v = clamp(1 - x, 1e-12, 1);
  return Math.exp(p * Math.log(u / peak) + q * Math.log(v / (1 - peak)));
}

// Tint (OkLab a, b) of wheel w at hue (degrees) and saturation (0..100).
function gradTint(w, hue, sat) {
  const [g1, g2] = GRAD_WHEEL_SAT[w];
  const h = hue * PI / 180, s = clamp(sat / 100, 0, 1);
  const angle = h + fourier(GRAD_TINT_ANGLE, h);
  const size = Math.exp(fourier(GRAD_TINT_SIZE, h) + GRAD_WHEEL_SIZE[w]) * s * (1 + g1 * (s - 1) + g2 * (s - 1) * (s - 1));
  return [size * Math.cos(angle), size * Math.sin(angle)];
}

// Share of the tint by lightness, at Blending (0..100) and Balance (-100..100); the global wheel ignores Balance.
function gradProfile(w, blending, balance) {
  const b = clamp(blending, 0, 100) / 100 - 0.5, c = w === 3 ? 0 : clamp(balance, -100, 100) / 100;
  const p = GRAD_SHARE[w];
  return Array.from({ length: GRID }, (_, i) => {
    const l = i / (GRID - 1);
    let sum = 0;
    for (let k = 0; k < 30; k += 15) {
      const f = j => p[k + j] + p[k + j + 1] * b + p[k + j + 2] * b * b + p[k + j + 3] * c + p[k + j + 4] * c * c;
      sum += f(0) * bump(l, Math.exp(f(5)), Math.exp(f(10)));
    }
    return Math.max(0, sum);
  });
}

// Wheel Luminance v (-100..100) as a lightness change by lightness.
function gradLuminance(w, v) {
  const t = clamp(v / 100, -1, 1), a = Math.abs(t), side = t < 0 ? 0 : 12, p = GRAD_LUM[w];
  return Array.from({ length: GRID }, (_, i) => {
    const l = i / (GRID - 1);
    let r = 0;
    for (let k = side; k < side + 12; k += 6) {
      const [g1, g2, p0, p1, q0, q1] = p.slice(k, k + 6);
      r += (g1 * a + g2 * a * a) * bump(l, Math.exp(p0 + p1 * a), Math.exp(q0 + q1 * a));
    }
    return Math.sign(t) * r;
  });
}

// Damping by chroma level (3) and angle bin (6, centres 15 to 165 degrees), row-major.
function gradDamping(w) {
  const [d0, d1, d2, e] = GRAD_DAMPING[w];
  return GRAD_CHROMA.map(ch => {
    const c = ch / 0.12;
    return [0, 1, 2, 3, 4, 5].map(j => {
      const a = (15 + 30 * j) * PI / 180;
      return 1 + Math.pow(c, Math.exp(e)) * (d0 + d1 * Math.cos(a) + d2 * Math.cos(2 * a));
    });
  });
}

// Grading stage: null when neutral. data = Luminance curve (65), then per wheel with a tint: tint (2),
// damping (18), profile (65). wheels = number of wheels with a tint.
export function gradingStage(s) {
  if (gradingNeutral(s)) return null;
  const g = s.grading ?? {};
  const blending = g.blending ?? 50, balance = g.balance ?? 0;
  const lum = new Float64Array(GRID);
  const wheels = [];
  WHEEL_NAMES.forEach((n, w) => {
    const wh = { hue: 0, sat: 0, lum: 0, ...g[n] };
    if (wh.sat > 0 && Number.isFinite(wh.sat) && Number.isFinite(wh.hue)) {
      wheels.push({ tint: gradTint(w, wh.hue, wh.sat), profile: gradProfile(w, blending, balance), damping: gradDamping(w) });
    }
    if (wh.lum !== 0 && Number.isFinite(wh.lum)) gradLuminance(w, wh.lum).forEach((v, i) => { lum[i] += v; });
  });
  const data = new Float32Array(GRID + wheels.length * 85);
  data.set(lum);
  wheels.forEach((wh, k) => {
    const o = GRID + k * 85;
    data.set(wh.tint, o);
    data.set(wh.damping.flat(), o + 2);
    data.set(wh.profile, o + 20);
  });
  return { wheels: wheels.length, data };
}

// OkLCh hue (radians) of a pure sRGB colour at HSV hue deg (oklch_hue_of_srgb_hue).
function oklabHue(deg) {
  const hp = (((deg % 360) + 360) % 360) / 60, x = 1 - Math.abs(hp % 2 - 1);
  const rgb = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.min(5, Math.floor(hp))];
  const lin = rgb.map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const lab = apply(LMS_TO_LAB, apply(REC2020_TO_LMS, apply(SRGB_TO_REC2020, lin)).map(Math.cbrt));
  return Math.atan2(lab[2], lab[1]);
}

// The 21 per-mask terms (finish.rs mask_terms). Missing fields count as 0.
export function maskTerms(adjust) {
  const g = k => adjust[k] ?? 0;
  const on = g('color_sat') > 0, hue = oklabHue(g('color_hue'));
  return [
    g('exposure'), g('temp') / 100, g('tint') / 100, g('contrast') / 100, g('highlights') / 100, g('shadows') / 100,
    g('whites') / 100, g('blacks') / 100, g('texture') / 100, g('clarity') / 100, g('dehaze') / 100, g('saturation') / 100,
    g('hue') / 100 * 0.6, g('sharpness') / 100, g('noise') / 100, g('moire') / 100, g('defringe') / 100,
    on ? 1 : 0, on ? Math.cos(hue) : 0, on ? Math.sin(hue) : 0, on ? g('color_sat') / 100 : 0,
  ];
}
