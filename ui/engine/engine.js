// LightCraft's colour pipeline (MIT or Apache 2.0, commit c383cfd) on the graphics card. The shaders in shaders/ are LightCraft's own;
// this file runs them in LightCraft's order. render() follows crates/gpu/src/render.rs, finish() follows params.rs.
import { toneTables, curveStage } from './tone.js';
import { whiteBalance, autoWhite, colourOps, mixerStage, gradingStage, maskTerms } from './colour.js';
import { denoise, prepare, toneBase, toneDetail, gaussian, resize, sharpenGain, airlight, groups1, groups2 } from './stages.js';
import { masks } from './masks.js';
import { grainTables, grainOf, GRAIN_SPLIT, GRAIN_LENGTH } from './grain.js';

const F = new Float32Array(1), U = new Uint32Array(F.buffer), f32 = v => { F[0] = v; return U[0]; };
// Shader files of each module, its buffers after the parameters (* = written to), and its entry points.
const MODULES = [
  [['load'], 'px:u32 lut dst*', 'load'],
  [['finish'], 'img log_l base_p clar tex dark masks aux out*:u32', 'main'],
  [['blur'], 'src dst*', 'box_h box_v median_h median_v transpose'],
  [['gauss'], 'src taps dst*', 'gauss_h gauss_v'],
  [['grid', 'resize'], 'src table:u32 dst* completed*:atomic<u32>', 'resize_h resize_v'],
  [['map'], 'a b c dst*', 'log_lum_k log_lum_pos_k dark_k guided_pre guided_ab guided_apply clamp_between_k nr_lum chroma_k subsample xguided_pre xguided_ab xguided_apply'],
  [['mask'], 'img log_l aux c* alpha*', 'shape combine finalize'],
];
const FLUSH = 16 << 20; // pixels per submission. Long ones make the whole screen stutter, and Windows resets a card that is busy for two seconds
const BAND = 12e6, MARGIN = .04, ALIGN = 240, PROXY = 384; // larger photos go through in bands of about BAND pixels, with MARGIN of the long edge as overlap.
// ALIGN: bands start on a row where the half-size and smaller copies inside the filters line up with those of a whole render

export async function createEngine() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.limits.maxStorageBuffersPerShaderStage < 10) throw Error('The colour tools need a graphics card that supports WebGPU. Updating the graphics driver may help');
  const L = adapter.limits, device = await adapter.requestDevice({ requiredLimits: { maxStorageBuffersPerShaderStage: 10, maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxBufferSize: L.maxBufferSize } });
  const text = n => fetch(new URL(`shaders/${n}.wgsl`, import.meta.url)).then(r => r.text()), constants = await text('constants'), common = await text('common'), kernels = {};
  const at = Object.fromEntries([...constants.matchAll(/const F_(\w+): u32 = (\d+)u/g)].map(m => [m[1], +m[2]])), WORDS = at.DEEP + 1;
  await Promise.all(MODULES.map(async ([files, names, entries]) => {
    const list = names.split(' ').map(b => { const [n, type = 'f32'] = b.split(':'); return { n: n.replace('*', ''), type, write: n.endsWith('*') }; });
    const code = constants + '@group(0) @binding(0) var<storage, read> P: array<u32>;\n' + list.map((b, i) => `@group(0) @binding(${i + 1}) var<storage, ${b.write ? 'read_write' : 'read'}> ${b.n}: array<${b.type}>;\n`).join('') + common + (await Promise.all(files.map(text))).join('\n');
    const module = device.createShaderModule({ code }), layout = device.createBindGroupLayout({ entries: [{}, ...list].map((b, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: b.write ? 'storage' : 'read-only-storage' } })) }), pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    await Promise.all(entries.split(' ').map(async entryPoint => { kernels[entryPoint] = { layout, pipeline: await device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }) }; }));
  }));

  /* ---------- recording ---------- */
  const { STORAGE, COPY_SRC, COPY_DST, MAP_READ } = GPUBufferUsage, usage = STORAGE | COPY_SRC | COPY_DST; let enc = null, pending = 0, lost = ''; const pool = new Map(), old = [];
  device.lost.then(i => { lost = i.message || 'The graphics card stopped responding'; });
  const rec = () => enc ??= device.createCommandEncoder(), flush = () => { if (enc) device.queue.submit([enc.finish()]); enc = null; pending = 0; for (const b of old.splice(0)) b.destroy(); };
  const wrap = (raw, len) => ({ raw, len }), none = wrap(device.createBuffer({ size: 16, usage }), 4);
  const made = data => { const raw = device.createBuffer({ size: Math.max(16, data.byteLength), usage, mappedAtCreation: true }); new Uint8Array(raw.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)); raw.unmap(); return raw; };
  const cx = {
    buffer: len => { const have = pool.get(len)?.pop(); if (have) return wrap(have, len); if (len * 4 > L.maxStorageBufferBindingSize) throw Error('The photo is too large for this graphics card'); return wrap(device.createBuffer({ size: Math.max(16, len * 4), usage }), len); },
    zeroed: len => { const b = cx.buffer(len); rec().clearBuffer(b.raw); return b; },
    upload: a => ({ ...wrap(made(a), a.length), once: true }), // destroyed when freed: nothing takes an upload from the pool
    copyInto: (src, dst, offset) => rec().copyBufferToBuffer(src.raw, 0, dst.raw, offset * 4, src.len * 4),
    copy: b => { const o = cx.buffer(b.len); cx.copyInto(b, o, 0); return o; },
    slice: (b, offset, len) => { const o = cx.buffer(len); rec().copyBufferToBuffer(b.raw, offset * 4, o.raw, 0, len * 4); return o; },
    free: (...list) => { for (const b of list) if (b) b.once ? old.push(b.raw) : pool.has(b.len) ? pool.get(b.len).push(b.raw) : pool.set(b.len, [b.raw]); }, // commands run in the order they were recorded, so a freed buffer can be reused at once
    run: (name, params, buffers, groups) => {
      const work = groups[0] * groups[1] * 256; if (pending && pending + work > FLUSH) flush(); pending += work;
      const { layout, pipeline } = kernels[name], p = made(Uint32Array.from(params)), spare = name.startsWith('resize') ? done : none, pass = (old.push(p), rec().beginComputePass());
      pass.setPipeline(pipeline); pass.setBindGroup(0, device.createBindGroup({ layout, entries: [p, ...buffers.map(b => (b || spare).raw)].map((buffer, binding) => ({ binding, resource: { buffer } })) })); pass.dispatchWorkgroups(...groups); pass.end();
    },
    read: async (b, len, offset = 0, Type = Float32Array) => { const m = device.createBuffer({ size: len * 4, usage: COPY_DST | MAP_READ }); rec().copyBufferToBuffer(b.raw, offset * 4, m, 0, len * 4); flush(); await m.mapAsync(GPUMapMode.READ).catch(() => { throw Error(lost || 'The graphics card ran out of memory'); }); const a = new Type(m.getMappedRange().slice(0)); m.destroy(); return a; },
  };
  const done = wrap(device.createBuffer({ size: 16, usage }), 4), drain = () => { flush(); for (const l of pool.values()) for (const b of l) b.destroy(); pool.clear(); };

  /* ---------- the photo ---------- */
  const lut = cx.upload(Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; })); let photo = null, grain = null;
  const linear = (first, n, m) => { const o = cx.buffer(3 * n); cx.run('load', [n, first, +!!m, ...[...(m || Array(9).fill(0))].map(f32)], [photo.px, lut, o], groups1(n)); return o; };
  async function checked(job) { // a failed allocation does not throw by itself, it gives black pictures
    device.pushErrorScope('out-of-memory'); device.pushErrorScope('validation');
    try { return await job(); } finally { flush(); const bad = await device.popErrorScope(), full = await device.popErrorScope(); if (bad || full || lost) throw Error(lost || (full ? 'The graphics card ran out of memory' : bad.message)); }
  }
  const load = (pixels, w, h, native) => checked(async () => {
    if (photo) cx.free(photo.px); drain(); photo = { px: cx.upload(new Uint32Array(pixels.buffer, pixels.byteOffset, w * h)), w, h, native: Math.max(native || 0, w, h) };
    const k = Math.min(1, PROXY / Math.max(w, h)), pw = Math.max(1, Math.round(w * k)), ph = Math.max(1, Math.round(h * k)), all = linear(0, w * h), small = resize(cx, all, [w, h], [pw, ph], 3, 'mitchell');
    photo.small = { w: pw, h: ph, rgb: await cx.read(small, 3 * pw * ph) }; cx.free(all, small); if (w * h > BAND) drain();
  });
  // What a band cannot see: the brightness range of the whole photo, and its haze. Both come from a small copy.
  async function whole(m, s, banded) {
    const { w, h, rgb } = photo.small, n = w * h, long = Math.max(w, h), log = new Float32Array(n), dark = new Float32Array(n), out = {}, any = k => s.masks.some(q => q.adjust[k]);
    for (let i = 0; i < n; i++) { let c = [rgb[3 * i], rgb[3 * i + 1], rgb[3 * i + 2]]; if (m) c = [0, 3, 6].map(r => Math.max(0, m[r] * c[0] + m[r + 1] * c[1] + m[r + 2] * c[2])); log[i] = Math.log2(Math.max(.2627 * c[0] + .678 * c[1] + .0593 * c[2], 1e-7) / .18); dark[i] = Math.min(...c); }
    if (s.light.highlights || any('highlights')) { const a = cx.upload(log), b = toneBase(cx, a, w, h, Math.max(1, .015 * long), toneDetail(long)); let v = (await cx.read(b, n)).sort(); const from = v.findIndex(x => x > -14); if (from > 0) v = v.subarray(from); out.range = [v[Math.floor(.02 * (v.length - 1))], v[Math.floor(.99 * (v.length - 1))]]; cx.free(a, b); }
    if (banded && (s.effects.dehaze || any('dehaze'))) { const a = cx.upload(dark), b = gaussian(cx, a, w, h, 1, Math.max(1, .02 * long)); out.air = airlight(await cx.read(b, n)); cx.free(a, b); }
    return out;
  }

  /* ---------- the last stage: everything that needs one pixel only ---------- */
  function finish(s, p, alpha, w, h, top, air, range) {
    const { w: W, h: H, native } = photo, long = Math.max(W, H), n = w * h, P = new Uint32Array(WORDS), u = (k, v) => { P[at[k]] = v; }, f = (k, ...v) => v.forEach((x, i) => { P[at[k] + i] = f32(x); });
    const parts = []; let size = 0; const add = a => { const o = size; if (a) { parts.push(a); size += a.length; } return o; };
    const t = toneTables(s); add(t.tone); add(t.chroma); u('SRGB_OFF', add(t.srgb)); u('CURVE_OFF', size);
    const curve = curveStage(s), mixer = mixerStage(s), grade = gradingStage(s), o = colourOps(s), l = s.light, e = s.effects, g = grainOf(s.grain.amount, long), v = s.vignette.amount / 100, gain = 2 ** l.exposure;
    u('STAGE', +!!curve); u('STAGE_OFF', add(curve)); f('STAGE_REFINE', 1); u('MSTAGE', +!!mixer); u('MSTAGE_OFF', add(mixer)); u('MGRADE', grade ? 1 + grade.wheels : 0); u('MGRADE_OFF', add(grade?.data));
    u('NMASK', s.masks.length); u('MASK_OFF', size); for (const m of s.masks) add(Float32Array.from(maskTerms(m.adjust))); u('LIGHT_OFF', size);
    u('W', w); u('H', h); f('GAIN', gain); f('EXPO_KNEE', .5); f('EV', l.exposure); f('AIR', air * gain); f('AIR_PRE', air); f('HL', l.highlights / 100); f('SH', l.shadows / 100); f('CLAR', e.clarity / 100); f('TEX', e.texture / 100 * (e.texture < 0 ? .67 : 1)); f('DEHAZE', e.dehaze / 100);
    if (range) { u('HS_RANGE', 1); f('HS_RANGE_LO', range[0] + l.exposure); f('HS_RANGE_HI', range[1] + l.exposure); }
    f('SHARPEN', s.detail.sharpen_amount / 150); f('SHARPEN_LIMIT', .0797744393); f('SHARPEN_GAIN', sharpenGain(long / native)); u('SHARPEN_V3', 1); u('SHP_OFF', p.texture ? n : 0);
    u('HAS_SHP', +!!p.sharpen); u('HAS_CLAR', +!!p.clarity); u('HAS_TEX', +!!p.texture); u('HAS_DARK', +!!p.dark); u('HAS_CHROMA', +!!(alpha && p.chroma));
    u('OPS_IDENTITY', +o.identity); f('VIBRANCE', o.vibrance); f('SATURATION', o.saturation); f('MIX_HUE', ...o.hue); f('MIX_SAT', ...o.sat); f('MIX_LUM', ...o.lum); u('BW', +o.bw); f('SKIN', .782661855); f('REFINE_SAT', 1); f('PEAK', 1);
    f('BANDH', .510109961, .921052992, 1.91615331, 2.48728919, -2.88309503, -1.67837703, -1.15596855, -.284092903);
    f('OUT_M', 1.34357822, -.282179683, -.0613985807, -.0652974546, 1.0757879, -.0104904631, .00282178726, -.0195984952, 1.01677668); f('OUT_Y', .228974566, .691738546, .0792869106); f('OUT_GAMMA', 1); // to Display P3
    f('VIG_VIEW', 0, top, W, H); if (v) { u('VIG', 1); f('VIG_AMOUNT', v); f('VIG_START', .625); f('VIG_WIDTH', .6); f('VIG_ASPECT_MIX', .5); f('VIG_POWER', 2); u('VIG_STYLE', 1); }
    if (g) { u('GRAIN', 1); u('GRAIN_MODEL', 1); f('GRAIN_K', g.k); f('GRAIN_FOOT', g.foot); P[at.GRAIN_SAT] = size; P[at.GRAIN_SAT + 1] = size + GRAIN_SPLIT; f('GRAIN_AFF', 1 / long, 0, 0, 1 / long, 0, top / long); grain ??= cx.upload(grainTables()); }
    const flat = new Float32Array(size); let i = 0; for (const a of parts) { flat.set(a, i); i += a.length; }
    const table = cx.upload(flat); if (!g) return { P, aux: table }; const aux = cx.buffer(size + GRAIN_LENGTH); cx.copyInto(table, aux, 0); cx.copyInto(grain, aux, size); cx.free(table); return { P, aux };
  }

  async function band(s, m, all, draft, y, h) {
    const { w, h: H, native } = photo, long = Math.max(w, H), n = w * h, img = linear(y * w, n, m), lin = await denoise(cx, img, w, h, s, native, long); if (lin !== img) cx.free(img);
    const p = await prepare(cx, lin, w, h, s, { long, native, draft }), alpha = s.masks.length ? masks(cx, lin, p.logL, w, h, s, { chroma: p.chroma, full: H, top: y }) : null, { P, aux } = finish(s, p, alpha, w, h, y, all.air ?? p.air, all.range);
    let fine = p.texture || p.sharpen; if (p.texture && p.sharpen) { fine = cx.buffer(2 * n); cx.copyInto(p.texture, fine, 0); cx.copyInto(p.sharpen, fine, n); }
    const out = cx.buffer(n), rows = Math.max(16, Math.floor((4 << 20) / w / 16) * 16);
    for (let y0 = 0; y0 < h; y0 += rows) { P[at.Y0] = y0; cx.run('main', P, [lin, p.logL, p.base, p.clarity, fine, p.dark, alpha, aux, out], groups2(w, Math.min(rows, h - y0), [16, 16])); }
    cx.free(...new Set([lin, p.logL, p.base, p.clarity, p.texture, p.sharpen, p.dark, p.chroma, fine, alpha, aux])); return out;
  }
  const whites = new Map(); // pictures of one burst share the white balance of the first
  const render = (s, draft) => checked(async () => {
    const { w, h, small } = photo, count = Math.max(1, Math.ceil(w * h / BAND)), auto = () => { if (!s.steady) return autoWhite(small.rgb); if (!whites.has(s.steady)) whites.set(s.steady, autoWhite(small.rgb)); return whites.get(s.steady); }, m = whiteBalance(s.wb.mode === 'auto' ? { ...s, wb: { mode: 'custom', ...auto() } } : s), result = new Uint8ClampedArray(w * h * 4), margin = Math.ceil(MARGIN * Math.max(w, h));
    try {
      const all = await whole(m, s, count > 1);
      for (let i = 0; i < count; i++) {
        const from = Math.round(h * i / count), to = Math.round(h * (i + 1) / count), y = count > 1 ? Math.floor(Math.max(0, from - margin) / ALIGN) * ALIGN : 0, end = count > 1 ? Math.min(h, to + margin) : h, out = await band(s, m, all, draft, y, end - y);
        result.set(new Uint8ClampedArray((await cx.read(out, w * (to - from), w * (from - y), Uint32Array)).buffer), from * w * 4); cx.free(out);
      }
    } finally { if (count > 1) drain(); }
    return { w, h, out: result };
  });
  return { load, render, get lost() { return lost; } };
}
