// Project state, assets and rendering. Originals are never changed: every edit is an instruction applied while drawing.
import { shapePath, drawLine, PATH } from './shapes.js';
import { motionBlur } from './motion.js';
import { partsOf, length, locate, schedule } from './clips.js';
import { covers } from './snap.js';
import { active, adjusted, toMasks } from './masks.js';
import { openMatte, cutOut, preview } from './videomatte.js';
import { burstLook, burstFull, burstRate } from './burstlook.js';
export const uid = () => Math.random().toString(36).slice(2, 10);
export const native = window.pc || null;                      // see native.js; absent when the page is opened in a browser
export const S = { P: null, sel: [], t: null, mode: null, dirty: () => { }, changed: () => { } };
export const assets = new Map();
const PROXY = 3000, DRAFT = 1400;
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
export const space = () => [...assets.values()].some(a => a.p3 && S.P?.layers.some(l => l.src === a.id)) ? 'display-p3' : 'srgb';
export const ctxOf = (c, sp = space()) => { const x = c.getContext('2d', { colorSpace: sp }); x.imageSmoothingQuality = 'high'; return x; };
export { mk };

/* ---------- assets ---------- */
const hex = b => [...new Uint8Array(b)].map(v => v.toString(16).padStart(2, '0')).join('');
function isP3(u8) { // finds the "Display P3" profile name, stored as ASCII or UTF-16
  const n = Math.min(u8.length, 1 << 20), pat = [...'Display P3'].map(c => c.charCodeAt(0));
  for (const step of [1, 2]) outer: for (let i = 0; i < n - 20; i++) { if (u8[i] !== 68) continue; for (let k = 1; k < 10; k++) if (u8[i + k * step] !== pat[k]) continue outer; return true; }
  return false;
}
async function decodeHeic(buf) {
  const lib = (await import('./vendor/libheif-bundle.mjs')).default; const h = lib(); if (h.ready) await h.ready;
  const im = new h.HeifDecoder().decode(new Uint8Array(buf))[0]; if (!im) throw Error('This HEIC file could not be read');
  const w = im.get_width(), hh = im.get_height(), sp = isP3(new Uint8Array(buf)) ? 'display-p3' : 'srgb', d = new ImageData(w, hh, { colorSpace: sp });
  await new Promise((ok, no) => im.display(d, r => r ? ok() : no(Error('HEIC decode failed'))));
  const c = mk(w, hh); c.getContext('2d', { colorSpace: sp }).putImageData(d, 0, 0); return c;
}
export const decode = async a => a.heic ? decodeHeic(await a.blob.arrayBuffer()) : createImageBitmap(a.blob);
export const isHeic = u8 => /^ftyp(hei|hev|mif|msf)/.test(String.fromCharCode(...u8.slice(4, 12)));
export async function addAsset(blob, name = '', known) {
  await S.tidying; // clean-up may be deleting this very photo; adding it afterwards stores it again
  const buf = await blob.arrayBuffer(), u8 = new Uint8Array(buf), id = known || hex(await crypto.subtle.digest('SHA-256', buf));
  if (assets.has(id)) return assets.get(id);
  const ext = (name.split('.').pop() || blob.type.split('/').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5);
  const a = { id, blob, name, ext, size: u8.length };
  a.heic = isHeic(u8); const vid = !a.heic && (/^(mp4|mov|webm|m4v|mkv)$/.test(ext) || blob.type.startsWith('video/'));
  if (vid) {
    a.kind = 'video'; const p = newPlayer(URL.createObjectURL(blob)), v = a.video = p.video; a.players = new Map([['', p]]);
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(Error('This video format is not supported on this PC')); });
    a.w = v.videoWidth; a.h = v.videoHeight; a.dur = v.duration; p.ready = true;
    if (/ burst\.mp4$/.test(name)) { a.burst = {}; a.burst.fps = await burstRate(a); const k = Math.min(1, 1000 / Math.max(a.w, a.h)); a.proxy = mk(a.w * k, a.h * k); ctxOf(a.proxy, 'srgb').drawImage(v, 0, 0, a.proxy.width, a.proxy.height); } // ponytail: a burst is known by its name
  } else {
    a.kind = 'image'; const b = await decode(a); a.w = b.width; a.h = b.height; a.p3 = isP3(u8); a.alpha = /^(png|webp|gif|avif)$/.test(ext);
    const k = Math.min(1, PROXY / Math.max(a.w, a.h)); a.proxy = mk(a.w * k, a.h * k);
    ctxOf(a.proxy, a.p3 ? 'display-p3' : 'srgb').drawImage(b, 0, 0, a.proxy.width, a.proxy.height); b.close?.(); nearest(a.proxy, .13); // the small copies now, not in the first frame of a drag
  }
  if (native && !known) await native.saveAsset(id, ext, buf);
  assets.set(id, a); // only once it is stored, or adding the same file again would skip the save
  return a;
}
export async function canvasAsset(c, name) { return addAsset(await toBlob(c, 'image/png'), name); }
export const toBlob = (c, type = 'image/png', q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(Error('The image is too large to encode')), type, q));

/* ---------- LightCraft develop settings ---------- */
export const DEV0 = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temp: 0, tint: 0, auto: false, vibrance: 0, saturation: 0, bw: false,
  texture: 0, clarity: 0, dehaze: 0, vignette: 0, grain: 0, sharpen: 0, noise: 0, blur: 0, mix: {}, wheels: {}, balance: 0, blending: 50, curve: {}, masks: [] };
export const isNeutral = d => !d || Object.entries(d).every(([k, v]) => k === 'blur' || k === 'blending' || (k === 'masks' ? !v.some(active) : k === 'mix' || k === 'wheels' || k === 'curve' ? !Object.values(v).some(o => Array.isArray(o) ? o.length : Object.entries(o).some(([n, x]) => n !== 'hue' || k === 'mix' ? x : 0)) : v === DEV0[k]));
export function toLightcraft(d, tint) {
  const L = [{ x: 0, y: 0 }, { x: 1, y: 1 }], cv = Object.fromEntries(Object.entries(d.curve).filter(([, p]) => p.length).map(([k, p]) => [k, p.map(([x, y]) => ({ x, y }))]));
  return { version: 1, process: 28, treatment: d.bw ? 'bw' : 'color',
    wb: d.auto ? { mode: 'auto' } : d.temp || d.tint ? { mode: 'custom', temp: Math.round(6500 * Math.pow(2, d.temp / 85)), tint: d.tint } : { mode: 'asShot' },
    light: { exposure: d.exposure, contrast: d.contrast, highlights: d.highlights, shadows: d.shadows, whites: d.whites, blacks: d.blacks },
    curve: { master: L, red: L, green: L, blue: L, ...cv }, color: { vibrance: d.vibrance, saturation: d.saturation }, mixer: d.mix, grading: { ...d.wheels, balance: d.balance, blending: d.blending },
    effects: { texture: d.texture, clarity: d.clarity, dehaze: d.dehaze }, vignette: { amount: d.vignette }, grain: { amount: d.grain }, detail: { sharpen_amount: d.sharpen, nr_luminance: d.noise }, masks: toMasks(d.masks, d.exposure, tint) };
}
let wk, wid = 0; const wait = new Map();
function worker() {
  if (wk) return wk; wk = new Worker('engine/worker.js', { type: 'module' });
  wk.onmessage = ({ data }) => { const p = wait.get(data.id); wait.delete(data.id); data.error ? p.no(Error(data.error)) : p.ok(data); };
  wk.onerror = e => { for (const p of wait.values()) p.no(Error(e.message || 'The colour engine failed')); wait.clear(); wk.terminate(); wk = null; };
  return wk;
}
const ask = (m, tr = []) => new Promise((ok, no) => { m.id = ++wid; wait.set(m.id, { ok, no }); worker().postMessage(m, tr); });
const p3Pixels = src => { const c = src.getContext ? src : (() => { const q = mk(src.width, src.height); ctxOf(q, 'display-p3').drawImage(src, 0, 0); return q; })(); return { w: c.width, h: c.height, px: c.getContext('2d').getImageData(0, 0, c.width, c.height, { colorSpace: 'display-p3' }) }; };
export async function develop(src, key, d, { draft, nativeLong, tint, steady } = {}) {
  const settings = { ...toLightcraft(d, tint), steady }; let r = await ask({ key, settings, draft });
  if (r.need) { const { w, h, px } = p3Pixels(src); r = await ask({ key, settings, draft, w, h, native: nativeLong, pixels: px.data.buffer }, [px.data.buffer]); }
  const o = mk(r.w, r.h); o.getContext('2d', { colorSpace: 'display-p3' }).putImageData(new ImageData(new Uint8ClampedArray(r.out), r.w, r.h, { colorSpace: 'display-p3' }), 0, 0);
  o.ms = r.ms; return o;
}

/* ---------- preview pixels: proxy -> colour -> matte ---------- */
const looks = new Map(); let busy = false; const queue = new Map();
const lookKey = l => l.src + JSON.stringify(l.dev || 0);
// While a mask is being made it shows in red, until it has a change to apply or when asked to stay visible.
const tintOf = l => { const m = S.mode; return m?.kind === 'mask' && m.l.id === l.id && (m.show || !adjusted(m.m)) ? m.m.id : 0; };
export let dragging = false; export const setDragging = v => { dragging = v; if (!v) S.dirty(); };
async function pump() {
  if (busy) return; const e = queue.entries().next().value; if (!e) return; queue.delete(e[0]); busy = true; const [lid, job] = e;
  try {
    const a = assets.get(job.src); let src = a.proxy, tag = a.id;
    if (job.draft) { const k = Math.min(1, DRAFT / Math.max(src.width, src.height)); if (k < 1) { a.small ??= (() => { const c = mk(src.width * k, src.height * k); ctxOf(c, a.p3 ? 'display-p3' : 'srgb').drawImage(src, 0, 0, c.width, c.height); return c; })(); src = a.small; tag += 's'; } }
    let c = await develop(src, tag, job.dev, { draft: job.draft, nativeLong: Math.max(a.w, a.h), tint: job.tint });
    if (a.alpha) { const x = c.getContext('2d'); x.globalCompositeOperation = 'destination-in'; x.drawImage(src, 0, 0, c.width, c.height); }
    if (!job.draft) nearest(c, .13); looks.set(lid, { key: job.key, draft: job.draft, c });
    if (looks.size > Math.max(24, S.P?.layers.length + 4)) looks.delete(looks.keys().next().value);
  } catch (e) { console.error(e); S.toast?.(e.message, true); looks.set(lid, { key: job.key, c: assets.get(job.src)?.proxy }); }
  busy = false; S.dirty(); if (!job.draft) S.changed(); pump();
}
export function lookOf(l) {
  const a = assets.get(l.src); if (a?.burst) return S.raw !== l.id && burstLook(l, a, localTime(l, timeOf(l))) || a.proxy; const tint = tintOf(l); if (!a?.proxy || S.raw === l.id || (!tint && isNeutral(l.dev))) return a?.proxy; // S.raw: the layer shown without its colours
  const id = l.id + (tint || ''), key = lookKey(l) + tint, have = looks.get(id);
  if (!have || have.key !== key || (have.draft && !dragging)) if (!(have?.key === key && dragging)) { queue.delete(id); queue.set(id, { key, tint, src: l.src, dev: structuredClone(l.dev), draft: dragging }); pump(); }
  return have ? have.c : a.proxy;
}
const mattes = new Map();
function withMatte(px, l, save = true) {
  if (!l.matte) return px; const m = assets.get(l.matte); if (!m) return px;
  const had = mattes.get(l.id); if (save && had && had.px === px && had.m === l.matte) return had.c;
  const c = mk(px.width, px.height), x = ctxOf(c, assets.get(l.src).p3 ? 'display-p3' : 'srgb'); x.drawImage(px, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(m.full || m.proxy, 0, 0, c.width, c.height);
  if (save) mattes.set(l.id, { px, m: l.matte, c }); return c;
}
// Depth of field. The subject is taken out before blurring, so its colours do not glow around it, and put back sharp on top.
// Ground at the subject's feet is as far away as the subject: it stays sharp there and blurs with distance.
// ponytail: everything behind the subject gets the same blur. A depth model could tell near from far.
const prepared = new WeakMap(); // what does not change with the sliders: the subject, and small copies with and without it
function blurBack(px, mask, { blur, ground, feet }, a) {
  const sp = a.p3 ? 'display-p3' : 'srgb', W = px.width, H = px.height, sigma = blur / 100 * .03 * Math.max(W, H); if (sigma < .3) return px;
  const k = 2 ** -Math.max(0, Math.ceil(Math.log2(sigma / 8))), n = ground ? 4 : 1, far = ground / 100 * .6 * H, layer = (w, h) => { const c = mk(w, h); return [c, ctxOf(c, sp)]; };
  let p = prepared.get(px); if (p?.mask !== mask) { const [top, t] = layer(W, H); t.drawImage(px, 0, 0); t.globalCompositeOperation = 'destination-in'; t.drawImage(mask, 0, 0, W, H); prepared.set(px, p = { mask, top }); }
  const [all, bare] = p[k] ??= (() => { const [c, x] = layer(W * k, H * k), [d, y] = layer(W * k, H * k); x.drawImage(px, 0, 0, c.width, c.height); y.drawImage(c, 0, 0); y.globalCompositeOperation = 'destination-out'; y.filter = 'blur(1px)'; for (let i = 0; i < 2; i++) y.drawImage(mask, 0, 0, d.width, d.height); return [c, d]; })();
  const w = all.width, h = all.height, [out, o] = layer(W, H); o.drawImage(px, 0, 0);
  for (let i = 1; i <= n; i++) {
    const [soft, s] = layer(w, h), [c, x] = layer(w, h); s.filter = `blur(${sigma * k * i / n}px)`; s.drawImage(bare, 0, 0); x.drawImage(all, 0, 0); for (let j = 0; j < 8; j++) x.drawImage(soft, 0, 0); // again and again fills the hole and the edges of the photo
    if (n > 1) { const full = far * i / n * k, y = feet * h, g = x.createLinearGradient(0, y - full, 0, y + full), at = (i - 1) / i / 2; g.addColorStop(0, '#000'); g.addColorStop(.5 - at, '#0000'); g.addColorStop(.5 + at, '#0000'); g.addColorStop(1, '#000'); x.globalCompositeOperation = 'destination-in'; x.fillStyle = g; x.fillRect(0, 0, w, h); }
    o.drawImage(c, 0, 0, W, H);
  }
  o.drawImage(p.top, 0, 0); if (a.alpha) { o.globalCompositeOperation = 'destination-in'; o.drawImage(px, 0, 0); } return out;
}
const hasFocus = l => l.dof?.on && !l.matte && assets.get(l.focus), focused = new WeakMap(); // per picture, then per layer
function withFocus(px, l) {
  const m = hasFocus(l); if (!m) return px; let had = focused.get(px); if (!had) focused.set(px, had = new Map());
  const key = l.focus + JSON.stringify(l.dof), was = had.get(l.id); if (was?.key === key) return was.c; const c = blurBack(px, m.proxy, l.dof, assets.get(l.src)); had.set(l.id, { key, c }); return c;
}
const hasMotion = l => l.motion?.on && l.motion.amount > 0, moved = new WeakMap(); let refused = false;
// `tick` counts the pictures of a video, which all come in the same canvas. Without it nothing is kept.
function withMotion(px, l, tick, full) {
  if (!hasMotion(l)) return px; const sp = assets.get(l.src).p3 ? 'display-p3' : 'srgb'; if (full) return motionBlur(px, l.motion, sp); let had = moved.get(px); if (!had) moved.set(px, had = new Map());
  const quick = dragging || (tick !== 0 && clock(l).on), key = tick + JSON.stringify(l.motion) + quick, was = had.get(l.id); if (tick != null && was?.key === key) return was.c;
  try { const c = motionBlur(px, l.motion, sp, quick ? 1000 : undefined); had.set(l.id, { key, c }); refused = false; return c; } catch (e) { if (!refused) { console.error(e); S.toast?.(e.message, true); } refused = true; return px; }
}
// Full-resolution pixels for export. Decoded from the untouched original each time.
export async function fullPixels(l) {
  const a = assets.get(l.src); let px = await decode(a);
  if (!isNeutral(l.dev)) { const s = px; px = await develop(px, 'full' + ++wid, l.dev); if (a.alpha) { const x = px.getContext('2d'); x.globalCompositeOperation = 'destination-in'; x.drawImage(s, 0, 0); } s.close?.(); }
  const f = hasFocus(l); if (f) { const b = await decode(f), c = blurBack(px, b, l.dof, a); b.close(); if (c !== px) px.close?.(); px = c; }
  if (l.matte) { const m = assets.get(l.matte); const b = await decode(m); const c = mk(px.width, px.height), x = ctxOf(c, a.p3 ? 'display-p3' : 'srgb'); x.drawImage(px, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(b, 0, 0, c.width, c.height); b.close(); px.close?.(); px = c; }
  const c = withMotion(px, l, null, true); if (c !== px) px.close?.(); return c;
}

/* ---------- geometry ---------- */
export function region(l, a) { // the part of the photo a layer shows, in photo pixels
  const ar = l.w / l.h, z = l.zoom || 1; let w, h; if (a.w / a.h > ar) { h = a.h; w = h * ar; } else { w = a.w; h = w / ar; } w /= z; h /= z;
  const x = Math.min(a.w - w, Math.max(0, (l.cx ?? .5) * a.w - w / 2)), y = Math.min(a.h - h, Math.max(0, (l.cy ?? .5) * a.h - h / 2)); return { x, y, w, h };
}
export const tiltZoom = l => { const t = Math.abs(l.tilt || 0) * Math.PI / 180; return t ? Math.cos(t) + Math.max(l.w / l.h, l.h / l.w) * Math.sin(t) : 1; };
const mctx = mk(1, 1).getContext('2d');
const fontOf = (l, k = 1) => `${l.italic ? 'italic ' : ''}${l.weight || 400} ${l.size * k}px "${l.font}", sans-serif`;
export function layoutText(l) {
  mctx.font = fontOf(l); mctx.letterSpacing = (l.track || 0) + 'px'; const pad = l.bg ? l.pad ?? l.size * .35 : 0, max = l.w - 2 * pad, out = [];
  for (const para of (l.upper ? l.text.toUpperCase() : l.text).split('\n')) { let cur = ''; for (const w of para.split(' ')) { const t = cur ? cur + ' ' + w : w; if (cur && mctx.measureText(t).width > max) { out.push(cur); cur = w; } else cur = t; } out.push(cur); }
  l.h = out.length * l.size * (l.lead || 1.2) + 2 * pad; return { lines: out, pad };
}

/* ---------- drawing ---------- */
const halves = new WeakMap(), scaleOf = c => { const m = c.getTransform(); return Math.hypot(m.a, m.b); };
// The smallest half, quarter or eighth of a preview that still has a pixel for every screen pixel. Shrinking the 3000 px original in every frame made dragging stutter.
function nearest(px, scale) {
  let list = halves.get(px); if (!list) halves.set(px, list = [px]); let i = 0;
  for (; scale <= .5 && Math.min(list[i].width, list[i].height) > 64; scale *= 2) { if (!list[++i]) { const s = list[i - 1], h = mk(s.width / 2, s.height / 2); ctxOf(h, px.getContext('2d').getContextAttributes().colorSpace).drawImage(s, 0, 0, h.width, h.height); list.push(h); } }
  return list[i];
}
function outline(l) {
  if (l.mask) return shapePath(l.mask, l.w, l.h); const p = new Path2D(), r = (l.radius || [0, 0, 0, 0]).map(v => Math.min(v, l.w / 2, l.h / 2)); r.some(v => v) ? p.roundRect(0, 0, l.w, l.h, r) : p.rect(0, 0, l.w, l.h); return p;
}
export const dashes = (style, w) => style === 'dash' ? [w * 3, w * 2] : style === 'dot' ? [w, w] : [];
function stroke(c, l, p) {
  const b = l.border; if (!b?.w) return; c.save(); c.strokeStyle = b.color; const w = b.w; c.lineJoin = l.radius?.some(v => v) ? 'round' : 'miter';
  c.setLineDash(dashes(b.style, w));
  if (b.pos === 'center') c.lineWidth = w; else { c.lineWidth = 2 * w; if (b.pos === 'outside') { const o = new Path2D(); o.rect(-9999, -9999, 29999, 29999); o.addPath(p); c.clip(o, 'evenodd'); } else c.clip(p); }
  c.stroke(p); c.restore();
}
function caption(c, l, t) {
  const line = l.captions?.find(s => t >= s.t0 && t < s.t1); if (!line?.text) return; const st = l.capStyle || {}, size = st.size || l.w * .055;
  c.save(); c.font = `700 ${size}px "${st.font || 'Instrument Sans'}"`; c.textAlign = 'center'; c.textBaseline = 'middle'; const w = c.measureText(line.text).width, y = l.h * (st.y ?? .86);
  if (st.box !== false) { c.fillStyle = st.bg || '#000000b8'; c.beginPath(); c.roundRect(l.w / 2 - w / 2 - size * .45, y - size * .75, w + size * .9, size * 1.5, size * .25); c.fill(); } c.fillStyle = st.color || '#ffffff'; c.fillText(line.text, l.w / 2, y); c.restore();
}
// Every video layer has its own clock, so each one plays and pauses alone. S.t, when set, replaces them all: the phone preview plays a whole slide from its start.
const clocks = new Map(); export const clock = l => { let k = clocks.get(l.id); if (!k) clocks.set(l.id, k = { t: 0, t0: 0, on: false }); return k; }, timeOf = l => S.t ?? clock(l).t, resetClocks = () => clocks.clear();
// Two layers can show the same file at different moments, so each layer also has its own player. ponytail: every copy of a video opens the file again; share players that stand still if many copies get slow.
function newPlayer(src) {
  const v = document.createElement('video'), p = { video: v, tick: 0, copies: {} }, shown = () => { p.tick++; S.dirty(); }, each = () => { shown(); v.requestVideoFrameCallback(each); };
  v.src = src; v.playsInline = true; v.preservesPitch = false; /* slowed sound gets deeper, as it does in the export */ v.preload = 'auto'; v.onseeked = shown; v.requestVideoFrameCallback(each); return p;
}
const uses = (id, a) => S.P?.layers.find(l => l.id === id && l.src === a.id);
export function player(l) {
  const a = assets.get(l.src); let p = a.players.get(l.id); if (p) return p; const free = [...a.players].find(([id]) => !uses(id, a)); if (free) { a.players.delete(free[0]); p = free[1]; } else { p = newPlayer(a.video.src); p.video.onloadeddata = () => { p.ready = true; p.tick++; S.changed(); }; }
  a.players.set(l.id, p); p.video.muted = !!l.mute; p.video.currentTime = localTime(l, timeOf(l)); return p;
}
export const picture = l => { const p = player(l); return p.ready ? p.video : assets.get(l.src).video; };
// Silences the players of layers that are hidden or gone, and closes the extra ones.
export function tidyPlayers() { for (const a of assets.values()) for (const [id, p] of a.players || []) { const l = uses(id, a); if (l && !l.hidden) continue; p.video.pause(); if (!l && p.video !== a.video) { a.players.delete(id); p.video.removeAttribute('src'); p.video.load(); } } }
export const parts = l => partsOf(l, assets.get(l.src)?.dur || 0);
export const localTime = (l, t) => locate(parts(l), t).at, speedAt = (l, t) => locate(parts(l), t).speed;
// Every new picture of a video is copied once, at the size it is shown, and drawn from that copy. Scaling a large video down 120 times a second made everything else wait.
function videoCopy(l, a, scale) { const v = player(l); let k = 1; while (k / 2 >= scale && k > .07) k /= 2; const p = v.copies[k] ??= { c: mk(a.w * k, a.h * k) }; if (p.tick !== v.tick) { p.tick = v.tick; ctxOf(p.c, 'srgb').drawImage(picture(l), 0, 0, p.c.width, p.c.height); } return p.c; }
const joined = new WeakMap();
function videoPixels(l, a, q, scale) {
  const m = l.matte && l.matteAt && assets.get(l.matte), cut = m && preview(l, player(l).video, m, first => { S.dirty(); if (first) S.changed(); }), look = a.burst && S.raw !== l.id && burstLook(l, a, localTime(l, q.t ?? timeOf(l)));
  if (look && cut) { let c = joined.get(l); if (!c) joined.set(l, c = mk(1, 1)); return cutOut(c, look, cut, look.width, look.height); } return look ? nearest(look, scale * a.w / look.width) : cut || (q.full ? picture(l) : videoCopy(l, a, scale));
}
function content(c, l, q) {
  if (l.type === 'image' || l.type === 'video') {
    const a = assets.get(l.src), p = outline(l), plain = !l.mask && !l.tilt && !l.radius?.some(v => v);
    if (!a) { if (q.full) return; c.fillStyle = '#d9d7dc'; c.fill(p); c.strokeStyle = '#86828d'; c.lineWidth = Math.max(2, l.w * .012); const s = Math.min(l.w, l.h) * .09; c.beginPath(); c.moveTo(l.w / 2 - s, l.h / 2); c.lineTo(l.w / 2 + s, l.h / 2); c.moveTo(l.w / 2, l.h / 2 - s); c.lineTo(l.w / 2, l.h / 2 + s); c.stroke(); stroke(c, l, p); return; }
    const r = region(l, a), scale = scaleOf(c) * tiltZoom(l) * l.w / r.w; let px = q.px?.get(l.id) || (a.kind === 'video' ? videoPixels(l, a, q, scale) : withMatte(lookOf(l), l)); if (!px) return;
    // In motion: quick scaling. The source has at most twice the pixels needed, so it looks the same and costs far less.
    if (!q.full && a.kind === 'image') px = withMotion(withFocus(nearest(px, scale * a.w / px.width), l), l, 0); if (a.kind === 'video') px = withMotion(px, l, l.matte ? null : player(l).tick, q.full); if (S.fast && !q.full) c.imageSmoothingQuality = 'low'; const pw = px.videoWidth || px.width, k = pw / a.w, d = l.dev || {}; c.save(); if (!plain) c.clip(p);
    if (a.kind === 'video' && l.dev && !a.burst) c.filter = `brightness(${Math.pow(2, d.exposure || 0)}) contrast(${1 + (d.contrast || 0) / 100}) saturate(${1 + (d.saturation || 0) / 100})`;
    if (l.tilt) { const z = tiltZoom(l); c.translate(l.w / 2, l.h / 2); c.rotate(l.tilt * Math.PI / 180); c.scale(z, z); c.translate(-l.w / 2, -l.h / 2); }
    c.drawImage(px, r.x * k, r.y * k, r.w * k, r.h * k, 0, 0, l.w, l.h); c.restore(); stroke(c, l, p); if (a.kind === 'video') caption(c, l, localTime(l, q.t ?? timeOf(l)));
  } else if (l.type === 'shape') {
    if (PATH[l.shape] === 'line') drawLine(c, l.shape, l.w, l.h, l.thick || 8, l.fill); else { const p = l.shape === 'square' && l.radius?.some(v => v) ? outline({ ...l, mask: 0 }) : shapePath(l.shape, l.w, l.h); if (l.fill !== 'none') { c.fillStyle = l.fill; c.fill(p); } stroke(c, l, p); }
  } else if (l.type === 'text') {
    const { lines, pad } = layoutText(l), lh = l.size * (l.lead || 1.2); if (l.bg) { c.fillStyle = l.bg; c.beginPath(); c.roundRect(0, 0, l.w, l.h, Math.min(l.radius?.[0] || 0, l.h / 2)); c.fill(); }
    c.font = fontOf(l); c.letterSpacing = (l.track || 0) + 'px'; c.textAlign = l.align || 'left'; c.textBaseline = 'middle'; const x = l.align === 'center' ? l.w / 2 : l.align === 'right' ? l.w - pad : pad;
    lines.forEach((s, i) => { const y = pad + lh * (i + .5); if (l.border?.w) { c.strokeStyle = l.border.color; c.lineWidth = l.border.w * 2; c.lineJoin = 'round'; c.strokeText(s, x, y); } c.fillStyle = l.fill; c.fillText(s, x, y); });
  } else if (l.type === 'draw') {
    c.save(); c.scale(l.w / l.vw, l.h / l.vh); c.lineCap = c.lineJoin = 'round'; for (const s of l.strokes) { c.strokeStyle = s.color; c.lineWidth = s.w; c.beginPath(); const p = s.pts; c.moveTo(p[0], p[1]); if (p.length === 2) c.lineTo(p[0] + .01, p[1]); for (let i = 2; i < p.length - 2; i += 2) c.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2); c.lineTo(p[p.length - 2], p[p.length - 1]); c.stroke(); } c.restore();
  }
}
export function paintLayer(c, l, k, q) {
  if (l.hidden) return; if (l.type === 'text') layoutText(l);
  const sh = l.shadow?.on ? l.shadow : null, blur = S.raw === l.id && !q.full ? 0 : l.dev?.blur || 0, op = l.opacity ?? 1, bl = l.blend || 'source-over', group = sh || blur || ((l.border?.w || l.captions?.length || l.bg) && (op < 1 || bl !== 'source-over'));
  const at = c.getTransform(), s = scaleOf(c), far = (Math.hypot(l.w, l.h) / 2 + (l.border?.w || 0) + (l.thick || 0) + 3 * blur * l.w / 1000 + (sh ? sh.dist + 2 * sh.blur : 0)) * s, mx = at.a * (l.x + l.w / 2) + at.c * (l.y + l.h / 2) + at.e, my = at.b * (l.x + l.w / 2) + at.d * (l.y + l.h / 2) + at.f;
  if (mx + far < 0 || my + far < 0 || mx - far > c.canvas.width || my - far > c.canvas.height) return; // out of view
  c.save(); c.translate(l.x + l.w / 2, l.y + l.h / 2); if (l.rot) c.rotate(l.rot * Math.PI / 180); if (l.fx || l.fy) c.scale(l.fx ? -1 : 1, l.fy ? -1 : 1);
  c.globalAlpha = op; c.globalCompositeOperation = bl;
  if (group) {
    const pad = (l.border?.w || 0) + (l.thick || 0) + 2, W = l.w + 2 * pad, H = l.h + 2 * pad, kk = Math.min(k, (q.full ? 16000 : 3000) / Math.max(W, H)), o = mk(Math.ceil(W * kk), Math.ceil(H * kk)), x = ctxOf(o); x.scale(kk, kk); x.translate(pad, pad); content(x, l, q);
    if (sh) { const a = sh.angle * Math.PI / 180; c.shadowColor = sh.color + Math.round(sh.op * 2.55).toString(16).padStart(2, '0'); c.shadowBlur = sh.blur * k; c.shadowOffsetX = Math.cos(a) * sh.dist * k; c.shadowOffsetY = Math.sin(a) * sh.dist * k; }
    if (blur) c.filter = `blur(${blur * l.w / 1000 * k}px)`; c.drawImage(o, -l.w / 2 - pad, -l.h / 2 - pad, o.width / kk, o.height / kk);
  } else { c.translate(-l.w / 2, -l.h / 2); content(c, l, q); }
  c.restore();
}
export function paintSlides(c, k, q = {}) { const P = S.P; P.slides.forEach((s, i) => { c.fillStyle = s.bg; c.fillRect(i * P.W, 0, P.W + (i < P.slides.length - 1 ? .5 : 0), P.H); }); for (const l of P.layers) paintLayer(c, l, k, q); }

/* ---------- export ---------- */
export function autoScale(cap = 100e6) { // enough pixels that no placed photo is reduced
  const P = S.P; let s = 1; for (const l of P.layers) { const a = assets.get(l.src); if (l.hidden || !a) continue; s = Math.max(s, region(l, a).w / l.w / tiltZoom(l)); }
  const want = s, max = Math.min(16384 / P.W, 16384 / P.H, Math.sqrt(cap / (P.W * P.H))); return { scale: Math.min(s, max), want, capped: want > max + 1e-6 };
}
export async function renderSlide(i, scale, transparent) {
  const P = S.P, x0 = i * P.W, px = new Map(), hit = P.layers.filter(l => !l.hidden && reach(l)[0] < x0 + P.W && reach(l)[1] > x0), c = mk(P.W * scale, P.H * scale), x = ctxOf(c);
  for (const l of hit) { if (l.type === 'image' && l.src) px.set(l.id, await fullPixels(l)); if (l.type !== 'video' || !l.src) continue; const m = l.matteAt && assets.get(l.matte), a = assets.get(l.src); let v = picture(l); if (a.burst && !isNeutral(l.dev)) { const c = mk(a.w, a.h); ctxOf(c, 'srgb').drawImage(v, 0, 0); px.set(l.id, v = await (await burstFull(l, a))(c, localTime(l, timeOf(l)))); } if (m) { const get = await openMatte(m.blob, l.matteAt); px.set(l.id, cutOut(mk(1, 1), v, await get(player(l).video.currentTime), a.w, a.h)); await get.close(); } }
  if (!transparent) { x.fillStyle = P.slides[i].bg; x.fillRect(0, 0, c.width, c.height); } x.scale(c.width / P.W, c.height / P.H); x.translate(-x0, 0); for (const l of hit) paintLayer(x, l, scale, { full: true, px });
  px.forEach(p => p.close?.()); return c;
}
export const reach = l => { const r = Math.hypot(l.w, l.h) / 2 + (l.shadow?.on ? l.shadow.dist + 2 * l.shadow.blur : 0) + (l.border?.w || 0), m = l.x + l.w / 2; return [l.rot || l.shadow?.on ? m - r : l.x - (l.border?.w || 0), l.rot || l.shadow?.on ? m + r : l.x + l.w + (l.border?.w || 0)]; };
export const videosIn = i => S.P.layers.filter(l => l.type === 'video' && l.src && !l.hidden && (i == null || covers(l, i, S.P.W)));
export const videoLen = v => Math.max(...v.map(l => length(parts(l))), 0);

// Instagram shows posts from 3:4 to 1.91:1 and stories at 9:16, all 1080 pixels wide.
export const siteSize = (site, P) => { const r = P.W / P.H; return site === 'story' ? [1080, 1920] : site === 'post' ? [1080, r >= .75 && r <= 1.91 ? Math.round(540 / r) * 2 : 1350] : null; };
export const fitScale = ([W, H], fit) => (fit === 'crop' ? Math.max : Math.min)(W / S.P.W, H / S.P.H);
// Puts a finished slide into a frame of another shape. The preview, images and video all go through here.
export function placeIn(o, src, fit, bg) {
  const x = o.ctx ??= ctxOf(o), W = o.width, H = o.height, k = (fit === 'crop' ? Math.max : Math.min)(W / src.width, H / src.height), w = src.width * k, h = src.height * k; x.fillStyle = bg; x.fillRect(0, 0, W, H);
  if (fit === 'blur' && (W - w > 1 || H - h > 1)) { const s = o.back ??= mk(W / 10, H / 10), y = s.ctx ??= ctxOf(s), q = Math.max(s.width / src.width, s.height / src.height) * 1.25; y.filter = `blur(${s.width / 18}px)`; y.drawImage(src, (s.width - src.width * q) / 2, (s.height - src.height * q) / 2, src.width * q, src.height * q); x.drawImage(s, 0, 0, W, H); }
  x.drawImage(src, (W - w) / 2, (H - h) / 2, w, h); return o;
}
export async function exportVideo({ slide, scroll, fps = 30, maxSide = 3840, size, fit, onProgress }) {
  const MB = await import('./vendor/mediabunny.min.mjs'), P = S.P, vids = videosIn(scroll ? null : slide), hold = 2.4, dur = scroll ? Math.max(P.slides.length * hold, 3) : videoLen(vids);
  let { scale } = autoScale(); scale = size ? fitScale(size, fit) : Math.min(Math.max(scale, 1), maxSide / Math.max(P.W, P.H), Math.sqrt(3840 * 2160 / (P.W * P.H))); /* above the pixels of 4K, H.264 encoders refuse to start */ const W = Math.round(P.W * scale / 2) * 2, H = Math.round(P.H * scale / 2) * 2, c = mk(W, H), x = c.getContext('2d', { alpha: false }); x.imageSmoothingQuality = 'high'; const out_ = size ? mk(...size) : c;
  const bitrate = Math.round(Math.min(120e6, out_.width * out_.height * fps * .22)), codec = await MB.getFirstEncodableVideoCodec(['avc', 'hevc', 'av1', 'vp9'], { width: out_.width, height: out_.height, bitrate }); if (!codec) throw Error('This PC has no video encoder available');
  const out = new MB.Output({ format: new MB.Mp4OutputFormat(), target: new MB.BufferTarget() }), vs = new MB.CanvasSource(out_, { codec, bitrate, keyFrameInterval: 1 }); out.addVideoTrack(vs, { frameRate: fps });
  const loud = vids.filter(l => !l.mute); let as, mix; if (loud.length) { mix = await mixAudio(loud, dur); if (mix && !await MB.canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: 256000 })) MB.registerAacEncoder(); const ac = mix && await MB.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: 48000, bitrate: 256000 }); if (ac) out.addAudioTrack(as = new MB.AudioBufferSource({ codec: ac, bitrate: 256000 })); }
  await out.start(); if (as) await as.add(mix); as?.close(); const n = Math.max(1, Math.round(dur * fps)), px = new Map(), feeds = [];
  for (const l of P.layers) if (l.type === 'image' && l.src && !l.hidden) px.set(l.id, await fullPixels(l));
  for (const l of vids) { const inp = new MB.Input({ source: new MB.BlobSource(assets.get(l.src).blob), formats: MB.ALL_FORMATS }), tr = await inp.getPrimaryVideoTrack(), t0 = await tr.getFirstTimestamp(), m = l.matte && l.matteAt && assets.get(l.matte); feeds.push({ l, t0, look: assets.get(l.src).burst && !isNeutral(l.dev) && await burstFull(l, assets.get(l.src)), cut: m && mk(1, 1), matte: m && await openMatte(m.blob, l.matteAt), it: new MB.CanvasSink(tr, { poolSize: 2 }).canvasesAtTimestamps((function* () { for (let i = 0; i < n; i++) yield t0 + localTime(l, i / fps); })()) }); }
  for (let i = 0; i < n; i++) {
    const t = i / fps; for (const f of feeds) { const r = (await f.it.next()).value; if (!r) continue; const v = f.look ? await f.look(r.canvas, r.timestamp - f.t0) : r.canvas; px.set(f.l.id, f.matte ? cutOut(f.cut, v, await f.matte(r.timestamp - f.t0), r.canvas.width, r.canvas.height) : v); }
    const e = q => q * q * (3 - 2 * q), u = Math.min(P.slides.length - 1, Math.max(0, t / dur * P.slides.length - .5)), at = scroll ? (Math.floor(u) + e(u % 1)) * P.W : slide * P.W;
    x.setTransform(W / P.W, 0, 0, H / P.H, -at * W / P.W, 0); paintSlides(x, W / P.W, { full: true, px, t }); if (size) placeIn(out_, c, fit, P.slides[scroll ? Math.round(at / P.W) : slide].bg); await vs.add(t, 1 / fps); if (i % 5 === 0) onProgress?.(i / n);
  }
  for (const f of feeds) { await f.it.return?.(); await f.matte?.close(); } vs.close(); await out.finalize(); return { blob: new Blob([out.target.buffer], { type: 'video/mp4' }), codec, W: out_.width, H: out_.height, dur };
}
export async function audioOf(a, rate = 48000) { try { return await new OfflineAudioContext(2, 1, rate).decodeAudioData(await a.blob.arrayBuffer()); } catch { return null; } }
async function mixAudio(ls, dur) { const o = new OfflineAudioContext(2, Math.ceil(dur * 48000), 48000); let any; for (const l of ls) { const b = await audioOf(assets.get(l.src)); if (!b) continue; any = 1; for (const p of schedule(parts(l), dur)) { const s = o.createBufferSource(); s.buffer = b; s.playbackRate.value = p.rate; s.connect(o.destination); s.start(p.at, p.offset, p.len); } } return any ? o.startRendering() : null; }
