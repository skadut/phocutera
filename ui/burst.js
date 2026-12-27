// A photo burst as one video, so trim, slow motion and export treat it like any other clip. The photos themselves are not changed.
import { mk, decode, develop, isNeutral, isHeic, uid } from './core.js';
const MOST = 3840 * 2160; // pixels. Above this many PCs cannot encode or play H.264
export const photo = async f => ({ name: f.name, blob: f, heic: isHeic(new Uint8Array(await f.slice(0, 12).arrayBuffer())) });

// One photo at most `long` on its longer side, with the colour edits of the photo it belongs to.
export async function frame(p, long, dev) {
  const b = await decode(p), k = Math.min(1, long / Math.max(b.width, b.height)), c = mk(b.width * k, b.height * k), x = c.getContext('2d', { colorSpace: 'display-p3' }), native = Math.max(b.width, b.height);
  x.imageSmoothingQuality = 'high'; x.drawImage(b, 0, 0, c.width, c.height); b.close?.(); return isNeutral(dev) ? c : develop(c, 'burst' + uid(), dev, { nativeLong: native });
}
export function cover(x, src) { const { width: W, height: H } = x.canvas, k = Math.max(W / src.width, H / src.height), w = src.width * k, h = src.height * k; x.drawImage(src, (W - w) / 2, (H - h) / 2, w, h); }

// w and h give the shape; `times` plays the photos again from the start.
export async function makeBurst(photos, { w, h, fps, times, dev, signal, onProgress }) {
  const m = await import('./vendor/mediabunny.min.mjs'), k = Math.min(1, 3840 / Math.max(w, h), Math.sqrt(MOST / (w * h))), W = Math.max(2, Math.round(w * k / 2) * 2), H = Math.max(2, Math.round(h * k / 2) * 2), c = mk(W, H), x = c.getContext('2d', { alpha: false }); x.imageSmoothingQuality = 'high';
  const bitrate = Math.round(Math.min(120e6, Math.max(2e6, W * H * fps * .5))), codec = await m.getFirstEncodableVideoCodec(['avc', 'hevc', 'av1', 'vp9'], { width: W, height: H, bitrate }); if (!codec) throw Error('This PC has no video encoder available');
  const file = async (src, fill) => { const out = new m.Output({ format: new m.Mp4OutputFormat(), target: new m.BufferTarget() }); out.addVideoTrack(src, { frameRate: fps }); try { await out.start(); await fill(); await out.finalize(); } catch (e) { await out.cancel().catch(() => { }); throw e; } return new Blob([out.target.buffer], { type: 'video/mp4' }); };
  const src = new m.CanvasSource(c, { codec, bitrate, keyFrameInterval: 1 }), once = await file(src, async () => { for (const [i, p] of photos.entries()) { signal?.throwIfAborted(); cover(x, await frame(p, Math.max(W, H) * 1.5, dev)); await src.add(i / fps, 1 / fps); onProgress?.((i + 1) / photos.length); } });
  if (times < 2) return once;
  // Every round is the same pictures, so the finished frames are copied instead of encoded again.
  const track = await new m.Input({ source: new m.BlobSource(once), formats: m.ALL_FORMATS }).getPrimaryVideoTrack(), decoderConfig = await track.getDecoderConfig(), t0 = await track.getFirstTimestamp(), list = [], again = new m.EncodedVideoPacketSource(codec); for await (const p of new m.EncodedPacketSink(track).packets()) list.push(p);
  return file(again, async () => { let n = 0; for (let r = 0; r < times; r++) for (const p of list) { signal?.throwIfAborted(); await again.add(p.clone({ timestamp: p.timestamp - t0 + r * photos.length / fps, sequenceNumber: n++ }), { decoderConfig }); } });
}
