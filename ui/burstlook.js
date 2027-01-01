// Colour for a burst video. It holds few pictures that repeat, so the photo engine colours each one once, and it is shown whenever its turn comes.
import { S, assets, mk, develop, isNeutral, DEV0, dragging, clock } from './core.js';
import { period } from './clips.js';
const LONG = 1600, ROOM = 40e6, KEEP = 600e6, EPS = .004; // ROOM: preview pixels for all pictures of one burst. KEEP: bytes of full-size pictures held during an export. EPS: MP4 rounds timestamps

// Work done once per burst. A failure is forgotten, so the next change of the colours tries again.
const once = (a, k, f) => a.burst[k] ??= f().catch(e => { a.burst[k] = null; throw e; });
const open = a => once(a, 'info', async () => {
  const m = await import('./vendor/mediabunny.min.mjs'), track = await new m.Input({ source: new m.BlobSource(a.blob), formats: m.ALL_FORMATS }).getPrimaryVideoTrack(), t0 = await track.getFirstTimestamp(), all = [];
  for await (const p of new m.EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) all.push([p.timestamp - t0, p.byteLength]); all.sort((x, y) => x[0] - y[0]); // a repeated round holds the same packets, so their sizes tell where it starts
  return { m, track, t0, times: all.map(p => p[0]), count: period(all.map(p => p[1])) };
});
// Photos per second as the file was made, or 0 when it cannot be read.
export const burstRate = a => open(a).then(({ times: t }) => t.length > 1 ? Math.round((t.length - 1) / t.at(-1) * 10) / 10 : 0, () => 0);
const index = ({ times, count }, t) => Math.max(0, times.findLastIndex(v => v <= t + EPS)) % count;
const pictures = (a, { m, track, t0, times, count }) => once(a, 'pictures', async () => {
  const k = Math.min(1, LONG / Math.max(a.w, a.h), Math.sqrt(ROOM / count / (a.w * a.h))), out = []; for await (const f of new m.CanvasSink(track, { width: Math.round(a.w * k), height: Math.round(a.h * k), fit: 'fill' }).canvases(t0, t0 + times[count - 1] + EPS)) out.push(f.canvas); return out.slice(0, count);
});
// Automatic white balance is measured on the first picture and kept for the rest, or the colour would flicker.
async function colour(a, src, key, dev, o) { if (dev.auto) await once(a, 'white', async () => { await develop(a.proxy, a.id + 'white', { ...DEV0, auto: true }, { steady: a.id }); return true; }); return develop(src, key, dev, { ...o, nativeLong: Math.max(a.w, a.h), steady: a.id }); }

const live = new Map();
// Lets go of the pictures of bursts that are no longer in the project. Undo colours them again.
export function burstTidy() { const L = S.P?.layers || []; for (const id of live.keys()) if (!L.some(l => l.id === id)) live.delete(id); for (const a of assets.values()) if (a.burst && !L.some(l => l.src === a.id)) a.burst.pictures = null; }
// The coloured picture of source moment t, or null while there is none. The one on screen is coloured first, then the others in playing order.
export function burstLook(l, a, t) {
  if (isNeutral(l.dev)) return null; let s = live.get(l.id); if (s?.src !== l.src) live.set(l.id, s = { src: l.src, looks: [] });
  s.key = JSON.stringify({ ...l.dev, blur: 0, masks: 0 }); s.dev = l.dev; if (!s.info) { if (!s.wait && s.failed !== s.key) s.wait = open(a).then(i => { s.info = i; S.dirty(); }, e => { console.error(e); s.wait = null; s.failed = s.key; S.toast?.(e.message, true); }); return null; }
  const n = s.info.count, i = s.at = index(s.info, t), fresh = k => { const c = s.looks[k]; return c?.key === s.key && (dragging || !c.draft); }; s.next = () => { for (let k = 0; k < (dragging ? 1 : n); k++) if (!fresh((s.at + k) % n)) return (s.at + k) % n; return -1; };
  if (!s.busy && s.failed !== s.key && s.next() >= 0) work(l.id, s, a);
  if (S.t != null || clock(l).on) for (let k = 0; k < n; k++) if (fresh((i - k + n) % n)) return s.looks[(i - k + n) % n].c; // until all are ready, hold the last one that is
  return s.looks[i]?.c || null;
}
async function work(id, s, a) {
  s.busy = true; try {
    const list = await pictures(a, s.info); for (let i; live.get(id) === s && (i = s.next()) >= 0;) { const { key } = s, draft = dragging; s.looks[i] = { key, draft, c: await colour(a, list[i], `${a.id}#${i}`, structuredClone(s.dev), { draft }) }; S.dirty(); }
  } catch (e) { console.error(e); s.failed = s.key; S.toast?.(e.message, true); } s.busy = false; S.dirty(); if (!dragging) S.changed();
}
// For exports: colours a full-size frame of source moment t. Pictures that come round again are kept while they fit.
export async function burstFull(l, a) {
  const info = await open(a), dev = structuredClone(l.dev), kept = new Map(); let room = KEEP, last = -1, c;
  return async (src, t) => { const i = index(info, t); if (i === last) return c; last = i; if (kept.has(i)) return c = kept.get(i); c = await colour(a, src, `full#${i}${Math.random()}`, dev); room -= c.width * c.height * 4; if (room > 0) kept.set(i, c); return c; };
}
