// Blur, detail and noise stages, ported from LightCraft (MIT or Apache 2.0) at c383cfd.
// Each cx.run below is one Rust cx.run in gpu/render.rs: same kernel, params, buffers and workgroups.

const F = new Float32Array(1), U = new Uint32Array(F.buffer);
const bits = v => ((F[0] = v), U[0]); // f32 bit pattern as a u32 word
const fr = Math.fround;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

const BASE_EPS = 0.35, CLARITY_EPS = 0.8, BASE_DETAIL = 0.0015, BASE_DETAIL_MAX = 24;
const COARSE = 3, CHROMA = 0.004, AIRLIGHT_STEP = 7, BAND = 4 << 20, TRANSPOSE_FROM = 8, MEDIAN_K = 4;

export const groups1 = n => {
  const g = Math.max(Math.ceil(n / 256), 1), x = Math.min(g, 32768);
  return [x, Math.ceil(g / x), 1];
};
export const groups2 = (w, h, [gx, gy]) => [Math.max(Math.ceil(w / gx), 1), Math.max(Math.ceil(h / gy), 1), 1];

// lightcraft_raster::blur::box_radii: three box passes approximating a Gaussian.
function boxRadii(sigma) {
  const s = clamp(fr(sigma), 0, 65536);
  const w0 = Math.floor(Math.sqrt(4 * s * s + 1));
  const wl = w0 % 2 ? w0 : w0 - 1, wu = wl + 2;
  const m = Math.round((12 * s * s - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  return [0, 1, 2].map(i => ((i < m ? wl : wu) - 1) / 2);
}
// radii_for: null when the blur leaves the image as it is.
const radiiFor = (sigma, w, h) => (!(sigma > 0.3) || !w || !h ? null : boxRadii(Math.min(sigma, Math.max(fr(2 * Math.max(w, h)), 1))));
const BOX_SIGMA_1 = Math.sqrt(boxRadii(1).reduce((a, r) => a + ((2 * r + 1) ** 2 - 1) / 12, 0));

// Settings with the Rust defaults filled in (craft-develop-model settings.rs) and the masks that take part.
function norm(s) {
  return {
    light: { highlights: 0, shadows: 0, ...s.light },
    effects: { texture: 0, clarity: 0, dehaze: 0, ...s.effects },
    detail: { sharpen_amount: 0, sharpen_radius: 1, nr_luminance: 0, nr_detail: 50, nr_contrast: 0, ...s.detail },
    masks: (s.masks || []).filter(m => m.visible && m.components.length > 0),
  };
}

// Output px per px of the original (local::detail_scale).
function detailScale(long, native) {
  const k = fr(long / Math.max(native, 1));
  return Number.isFinite(k) ? clamp(k, 0, 1) : 1;
}

function nrRadius(sigma) {
  return sigma >= 1 ? [sigma, 1] : [1, Math.min((sigma / BOX_SIGMA_1) ** 2, 1)];
}

// Luminance NR parameters (local::nr_params, colour NR not ported).
function nrLum(D, scale) {
  const lum = fr(D.nr_luminance / 100);
  if (!(lum > 0)) return null;
  const [sigma, wgt] = nrRadius(fr(fr(1 + 2.5 * lum) * scale));
  if (wgt < 0.01) return null;
  const detail = fr(D.nr_detail / 100);
  const eps = Math.max(fr(fr(0.002 + lum * lum * 0.25 * (1 - 0.7 * detail)) * scale * scale), 1e-7);
  return { sigma, eps, k: fr(Math.sqrt(lum) * wgt) };
}

const mitchell = x => (x < 1 ? (7 * x - 12) * x * x + 16 / 3 : x < 2 ? ((-7 / 3 * x + 12) * x - 20) * x + 32 / 3 : 0) / 6;

// Resample taps of lightcraft_raster::resample::weights, packed for the resize kernels:
// per output [first source index, tap count, offset of its weights], then the weights as f32 bits.
function taps(src, dst, filter) {
  const scale = fr(src / dst), fscale = Math.max(scale, 1), support = fr({ box: 0.5, bilinear: 1, mitchell: 2 }[filter] * fscale);
  const rows = [];
  for (let i = 0; i < dst; i++) {
    const center = fr(fr(i + 0.5) * scale);
    const lo = Math.max(Math.floor(fr(center - support)), 0), hi = Math.min(Math.ceil(fr(center + support)), src);
    const w = [];
    for (let j = lo; j < hi; j++) {
      const x = Math.abs(fr(fr(fr(j + 0.5) - center) / fscale));
      w.push(filter === 'box' ? (x <= 0.5 ? 1 : 0) : filter === 'mitchell' ? mitchell(x) : Math.max(1 - x, 0));
    }
    const sum = w.reduce((a, b) => fr(a + b), 0);
    rows.push([lo, Math.abs(sum) > 1e-8 ? w.map(v => fr(v / sum)) : w.map(() => fr(1 / w.length))]);
  }
  const base = dst * 3, ws = rows.flatMap(r => r[1]);
  const out = new Uint32Array(base + ws.length);
  new Float32Array(out.buffer, base * 4).set(ws);
  let off = 0;
  rows.forEach(([lo, w], i) => {
    out.set([lo, w.length, base + off], 3 * i);
    off += w.length;
  });
  return out;
}

// Cx::grid: bands of rows, each with the row-start word after the params; no completion counter.
function grid(cx, name, params, [a, b, c], [w, h]) {
  const [nx, ny] = groups2(w, h, [16, 16]);
  const rows = Math.max(Math.floor(BAND / 256 / nx), 1);
  for (let y = 0; y < ny; y += rows) cx.run(name, [...params, y * 16], [a, b, c, null], [nx, Math.min(rows, ny - y), 1]);
}

// lightcraft_raster::resample::resize, for 'box', 'bilinear' or 'mitchell'.
export function resize(cx, src, [sw, sh], [dw, dh], nc, filter) {
  dw = Math.max(dw, 1);
  dh = Math.max(dh, 1);
  if (sw === dw && sh === dh) return cx.copy(src);
  const tx = cx.upload(taps(sw, dw, filter)), tmp = cx.buffer(dw * sh * nc);
  grid(cx, 'resize_h', [sw, sh, dw, nc], [src, tx, tmp], [dw, sh]);
  cx.free(tx);
  const ty = cx.upload(taps(sh, dh, filter)), out = cx.buffer(dw * dh * nc);
  grid(cx, 'resize_v', [dw, sh, dh, nc], [tmp, ty, out], [dw, dh]);
  cx.free(tmp, ty);
  return out;
}

// One box pass (box_h or box_v) of radius r over the image of dims [w, h].
function boxPass(cx, horizontal, src, dst, [w, h], nc, r) {
  const chunk = Math.min(Math.max(2 * r + 1, 16), Math.max(h, 16));
  const p = [w, h, nc, r, chunk];
  if (horizontal) cx.run('box_h', p, [src, dst], groups2(w, h, [64, 4]));
  else cx.run('box_v', p, [src, dst], groups2(w, Math.ceil(h / chunk), [64, 4]));
}

// Gaussian blur as three box passes each way. Wide radii run vertical passes on transposed images.
export function gaussian(cx, src, w, h, nc, sigma) {
  const radii = radiiFor(sigma, w, h);
  if (!radii) return cx.copy(src);
  const nz = radii.filter(r => r > 0), steps = [];
  if (nz.some(r => r >= TRANSPOSE_FROM)) {
    steps.push({ t: [w, h] });
    nz.forEach(r => steps.push({ horizontal: false, r, dims: [h, w] }));
    steps.push({ t: [h, w] });
  } else nz.forEach(r => steps.push({ horizontal: true, r, dims: [w, h] }));
  nz.forEach(r => steps.push({ horizontal: false, r, dims: [w, h] }));
  if (!steps.length) return cx.copy(src);
  const bufs = [cx.buffer(w * h * nc), cx.buffer(w * h * nc)];
  steps.forEach((st, i) => {
    const out = bufs[i % 2], from = i ? bufs[(i + 1) % 2] : src;
    if (st.t) cx.run('transpose', [st.t[0], st.t[1], nc], [from, out], groups2(st.t[0], st.t[1], [16, 16]));
    else boxPass(cx, st.horizontal, from, out, st.dims, nc, st.r);
  });
  const last = (steps.length - 1) % 2;
  cx.free(bufs[1 - last]);
  return bufs[last];
}

function gaussTaps(sigma) {
  const s = clamp(sigma, 0.05, 64), r = Math.ceil(3 * s), t = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp((i - r) ** 2 * -0.5 / (s * s)));
  const sum = t.reduce((a, b) => a + b, 0);
  return Float32Array.from(t, v => v / sum);
}

// local::sharpen_gain: a smaller copy needs more or less sharpening than the blur alone gives. raw: output px per px of the original.
export function sharpenGain(raw) {
  if (raw >= 1) return 1;
  const t = gaussTaps(Math.max(raw, 0.5)), response = t.reduce((a, v, i) => a + ((i + (t.length >> 1)) % 2 ? -v : v), 0);
  return 1 + (-Math.expm1(-0.5 * Math.PI ** 2 * raw * raw) / Math.max(1 - response, 1e-6) - 1) * clamp((1 - raw) / 0.5, 0, 1);
}

// Exact Gaussian of a one-channel plane (sharpening).
function gaussianFir(cx, src, w, h, sigma) {
  const t = gaussTaps(sigma), r = t.length >> 1, tb = cx.upload(t);
  const tmp = cx.buffer(w * h), out = cx.buffer(w * h), p = [w, h, r];
  cx.run('gauss_h', p, [src, tb, tmp], groups2(w, h, [16, 16]));
  cx.run('gauss_v', p, [tmp, tb, out], groups2(w, h, [16, 16]));
  cx.free(tmp, tb);
  return out;
}

export function map(cx, k, n, extra, [a = null, b = null, c = null], out) {
  cx.run(k, [n, ...extra], [a, b, c, out], groups1(n));
}

// Separable median (local::median_hv), radius capped at BASE_DETAIL_MAX.
function medianHv(cx, p, w, h, r) {
  const pr = [w, h, 1, Math.min(r, BASE_DETAIL_MAX)], tmp = cx.buffer(w * h), out = cx.buffer(w * h);
  cx.run('median_h', pr, [p, tmp], groups2(Math.ceil(w / MEDIAN_K), h, [16, 16]));
  cx.run('median_v', pr, [tmp, out], groups2(w, Math.ceil(h / MEDIAN_K), [16, 16]));
  cx.free(tmp);
  return out;
}

// local::detail_free. Only reached with r > 0 (tone base with detail 0 takes the guided filter alone).
function detailFree(cx, l, w, h, r) {
  const fine = medianHv(cx, l, w, h, r);
  const lw = Math.max(Math.ceil(w / COARSE), 1), lh = Math.max(Math.ceil(h / COARSE), 1);
  const lo = resize(cx, l, [w, h], [lw, lh], 1, 'box');
  const loMed = medianHv(cx, lo, lw, lh, r);
  cx.free(lo);
  const coarse = resize(cx, loMed, [lw, lh], [w, h], 1, 'bilinear');
  cx.free(loMed);
  const out = cx.buffer(w * h);
  map(cx, 'clamp_between_k', w * h, [], [l, fine, coarse], out);
  cx.free(fine, coarse);
  return out;
}

function guidedCoeffs(cx, p, w, h, sigma, eps) {
  const n = w * h, pp = cx.buffer(2 * n);
  map(cx, 'guided_pre', n, [], [p], pp);
  const m = gaussian(cx, pp, w, h, 2, sigma);
  cx.free(pp);
  const ab = cx.buffer(2 * n);
  map(cx, 'guided_ab', n, [bits(eps)], [m], ab);
  cx.free(m);
  const out = gaussian(cx, ab, w, h, 2, sigma);
  cx.free(ab);
  return out;
}

// Self-guided filter (local::guided).
function guided(cx, p, w, h, sigma, eps) {
  const ab = guidedCoeffs(cx, p, w, h, sigma, eps), q = cx.buffer(w * h);
  map(cx, 'guided_apply', w * h, [], [p, ab, null], q);
  cx.free(ab);
  return q;
}

// Fast guided filter (local::guided_fast): coefficients on a subsampled grid.
function guidedFast(cx, p, w, h, sigma, eps) {
  const s = clamp(Math.floor(fr(sigma / 3)), 1, 16);
  if (s <= 1) return guided(cx, p, w, h, sigma, eps);
  const lw = Math.max(Math.ceil(w / s), 1), lh = Math.max(Math.ceil(h / s), 1);
  const lo = resize(cx, p, [w, h], [lw, lh], 1, 'box');
  const ab = guidedCoeffs(cx, lo, lw, lh, fr(sigma / s), eps);
  cx.free(lo);
  const up = resize(cx, ab, [lw, lh], [w, h], 2, 'bilinear');
  cx.free(ab);
  const q = cx.buffer(w * h);
  map(cx, 'guided_apply', w * h, [], [p, up, null], q);
  cx.free(up);
  return q;
}

// Highlights/shadows base for V8+ (local::tone_base with keeps_gaps); detail 0 is V1 (no median).
export function toneBase(cx, l, w, h, sigma, detail) {
  if (!detail) return guidedFast(cx, l, w, h, sigma, BASE_EPS);
  const m = detailFree(cx, l, w, h, detail);
  const out = guidedFast(cx, m, w, h, sigma, BASE_EPS);
  cx.free(m);
  return out;
}

export const toneDetail = long => Math.min(Math.round(BASE_DETAIL * long), BASE_DETAIL_MAX);

// Radii of the spatial planes (local::plane_sigmas, V28 with pixel sharpening; lr_tone off).
function planeSigmas(s, px, native, draft) {
  const { light: L, effects: E, detail: D, masks } = norm(s);
  const any = k => masks.some(m => (m.adjust[k] ?? 0) !== 0), ppl = fr(px);
  const toneActive = L.highlights !== 0 || L.shadows !== 0 || any('highlights') || any('shadows');
  let base = Math.max(fr(0.015 * ppl), 1);
  if (draft) base = Math.min(base, 24);
  // ponytail: sharpen_gain(raw) > 0 reduced to raw > 0 (its response stays below 1 for these taps).
  // Ceiling: raw² underflows f32 near 1e-19 px. Upgrade: port gauss_taps/sharpen_gain.
  const raw = fr(clamp(D.sharpen_radius, 0.1, 10) * px / Math.max(native, 1));
  return {
    base: toneActive ? base : null,
    baseDetail: toneActive ? toneDetail(px) : 0,
    clarity: E.clarity !== 0 || any('clarity') ? Math.max(fr(0.012 * ppl), 1) : null,
    texture: E.texture !== 0 || any('texture') || any('noise') || masks.some(m => (m.adjust.defringe ?? 0) > 0) ? Math.max(fr(0.0018 * ppl), 0.6) : null,
    sharpen: (D.sharpen_amount !== 0 || any('sharpness')) && raw > 0 && raw < Infinity ? clamp(raw, 0.5, 64) : null,
    dark: E.dehaze !== 0 || any('dehaze') ? Math.max(fr(0.02 * ppl), 1) : null,
    chroma: any('moire') || masks.some(m => (m.adjust.noise ?? 0) > 0) ? Math.max(fr(CHROMA * ppl), 1) : null,
  };
}

// local::airlight_of: 99.5th percentile of the sampled dark channel, at least 0.05.
export function airlight(v) {
  if (!v.length) return 1;
  const a = Float32Array.from(v).sort(), k = Math.min(Math.floor(v.length * 0.995), v.length - 1);
  return Math.max(a[k], 0.05);
}

// Luminance noise reduction (local::denoise without colour NR). Returns img itself when off.
export function denoise(cx, img, w, h, s, native, long = Math.max(w, h)) {
  const { detail: D } = norm(s);
  const lum = nrLum(D, detailScale(long, native));
  if (!lum) return img;
  const n = w * h, contrast = clamp(fr(D.nr_contrast / 100), 0, 1);
  const l = cx.buffer(n);
  map(cx, 'log_lum_pos_k', n, [], [img], l);
  const f = guided(cx, l, w, h, lum.sigma, lum.eps), out = cx.buffer(n * 3);
  map(cx, 'nr_lum', n, [bits(lum.k), bits(contrast)], [img, l, f], out);
  cx.free(l, f);
  return out;
}

// The spatial planes of the render (local::prepare, no cached planes, no whole-frame context).
export async function prepare(cx, lin, w, h, s, { long, native, draft }) {
  const n = w * h, sig = planeSigmas(s, long, native, draft);
  const logL = cx.buffer(n);
  map(cx, 'log_lum_k', n, [], [lin], logL);
  const base = sig.base ? toneBase(cx, logL, w, h, sig.base, sig.baseDetail) : logL;
  const clarity = sig.clarity ? guidedFast(cx, logL, w, h, sig.clarity, CLARITY_EPS) : null;
  const texture = sig.texture ? gaussian(cx, logL, w, h, 1, sig.texture) : null;
  const sharpen = sig.sharpen ? gaussianFir(cx, logL, w, h, sig.sharpen) : null;
  let dark = null, air = 1;
  if (sig.dark) {
    const d0 = cx.buffer(n);
    map(cx, 'dark_k', n, [], [lin], d0);
    dark = gaussian(cx, d0, w, h, 1, sig.dark);
    cx.free(d0);
    const m = Math.ceil(n / AIRLIGHT_STEP), sub = cx.buffer(m);
    map(cx, 'subsample', m, [AIRLIGHT_STEP], [dark], sub);
    air = airlight(await cx.read(sub, m));
    cx.free(sub);
  }
  let chroma = null;
  if (sig.chroma) {
    const ch = cx.buffer(n * 3);
    map(cx, 'chroma_k', n, [], [lin], ch);
    chroma = gaussian(cx, ch, w, h, 3, sig.chroma);
    cx.free(ch);
  }
  return { logL, base, clarity, texture, sharpen, dark, chroma, air };
}
