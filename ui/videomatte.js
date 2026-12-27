// Video background removal. The mask is its own small video, one key frame per source frame, so any moment opens at once and the original is never touched.
const MB = () => import('./vendor/mediabunny.min.mjs');
const LONG = 1280, EPS = .004; // EPS: MP4 rounds timestamps, so ask slightly late
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const open = async blob => { const m = await MB(), track = await new m.Input({ source: new m.BlobSource(blob), formats: m.ALL_FORMATS }).getPrimaryVideoTrack(); return { m, track, t0: await track.getFirstTimestamp() }; };

// Runs the model over source seconds from..to. ask({ rgba, w, h, reset }) returns the mask of one frame.
export async function makeMatte({ blob, w, h }, from, to, ask, { onProgress, signal } = {}) {
  const { m, track, t0 } = await open(blob), k = Math.min(1, LONG / Math.max(w, h)), W = Math.round(w * k / 2) * 2, H = Math.round(h * k / 2) * 2;
  const fps = Math.min(120, Math.max(1, (await track.computePacketStats(120)).averagePacketRate)), bitrate = Math.round(W * H * fps * .3), codec = await m.getFirstEncodableVideoCodec(['avc', 'hevc', 'av1', 'vp9'], { width: W, height: H, bitrate }); if (!codec) throw Error('This PC has no video encoder available');
  const c = canvas(W, H), x = c.getContext('2d', { alpha: false }), out = new m.Output({ format: new m.Mp4OutputFormat(), target: new m.BufferTarget() }), src = new m.CanvasSource(c, { codec, bitrate, keyFrameInterval: 0 }); out.addVideoTrack(src);
  let base = null; await out.start();
  try {
    for await (const f of new m.CanvasSink(track, { width: W, height: H, fit: 'fill', poolSize: 2 }).canvases(t0 + from, t0 + to)) {
      signal?.throwIfAborted(); const g = f.canvas.getContext('2d'), d = g.getImageData(0, 0, W, H), { alpha } = await ask({ rgba: d.data, w: W, h: H, reset: base == null }); base ??= f.timestamp;
      for (let i = 0; i < alpha.length; i++) { const p = i * 4; d.data[p] = d.data[p + 1] = d.data[p + 2] = alpha[i]; d.data[p + 3] = 255; }
      x.putImageData(d, 0, 0); await src.add(f.timestamp - base, f.duration || 1 / fps); onProgress?.(Math.min(1, (f.timestamp - t0 + 1 / fps - from) / (to - from)));
    }
    if (base == null) throw Error('This part of the video has no frames'); await out.finalize();
  } catch (e) { await out.cancel().catch(() => { }); throw e; }
  return { blob: new Blob([out.target.buffer], { type: 'video/mp4' }), at: [Math.max(0, base - t0), to] }; // `to` even when the picture ends before the sound: its last frame stays up
}

// Mask frame for a source moment as a canvas with real transparency; null outside the covered range.
export async function openMatte(blob, [a, b]) {
  const { m, track, t0 } = await open(blob), sink = new m.CanvasSink(track, { poolSize: 3 }); let c, x, it, now, next;
  const step = async () => { now = next; next = (await it.next()).value; };
  const seek = async q => { // moving forward keeps the decoder open; a jump starts it again
    if (!now || q < now.timestamp || q > now.timestamp + 1) { await it?.return(); it = sink.canvases(q); next = null; await step(); await step(); } while (next && next.timestamp <= q) await step(); return now;
  };
  const get = async t => {
    if (t < a - EPS || t > b + EPS) return null; const f = await seek(t0 + Math.max(0, t - a) + EPS); if (!f) return null;
    if (!c) { c = canvas(f.canvas.width, f.canvas.height); x = c.getContext('2d'); x.filter = 'url(#grey-to-alpha)'; x.globalCompositeOperation = 'copy'; } x.drawImage(f.canvas, 0, 0); return c;
  };
  get.close = () => it?.return(); return get;
}
// `into` is reused as it is: resizing it for every frame, or asking for high-quality scaling, doubles the export time.
export function cutOut(into, frame, matte, w, h) { if (into.width !== w || into.height !== h) { into.width = w; into.height = h; } const x = into.getContext('2d'); x.globalCompositeOperation = 'copy'; x.drawImage(frame, 0, 0, w, h); x.globalCompositeOperation = 'source-over'; if (matte) { x.globalCompositeOperation = 'destination-in'; x.drawImage(matte, 0, 0, w, h); x.globalCompositeOperation = 'source-over'; } return into; }

// Preview: every frame the player shows is copied, masked, then shown, so picture and mask always belong together.
const live = new Map();
export function preview(l, video, matte, changed) {
  const key = l.id + l.src + l.matte, now = performance.now(); let s = live.get(key); if (s?.video === video) { s.used = now; return s.shown; } s?.close();
  for (const [k, old] of live) if (now - old.used > 5000 && k !== key) { old.close(); live.delete(k); }
  live.set(key, s = { video, used: now, shown: null }); const at = l.matteAt, get = openMatte(matte.blob, at); let raw = canvas(1, 1), spare = canvas(1, 1), busy = false, again = false; s.close = () => { s.stop = true; get.then(g => g.close()); };
  const show = async t => {
    if (busy) { again = true; return; } busy = true; try { const k = video.paused ? 1 : Math.min(1, LONG / Math.max(video.videoWidth, video.videoHeight)), w = Math.round(video.videoWidth * k), h = Math.round(video.videoHeight * k); cutOut(raw, video, null, w, h); const m = await (await get)(t); cutOut(spare, raw, m, w, h); const first = !s.shown; [s.shown, spare] = [spare, s.shown || canvas(1, 1)]; changed(first); } catch (e) { console.warn('Mask preview:', e); } busy = false;
    if (again) { again = false; if (video.paused) show(video.currentTime); }
  };
  const each = (_, f) => { if (s.stop) return; video.requestVideoFrameCallback(each); show(f.mediaTime); }; video.requestVideoFrameCallback(each); show(video.currentTime); return null;
}
