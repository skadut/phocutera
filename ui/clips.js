// A video layer plays its parts back to back, then starts over. A part is { in, out, speed } with in and out in seconds of the source file; speed .5 is half speed, absent is normal.
export const MIN = .1;
export const partsOf = (l, dur) => l.clips?.length ? l.clips : [{ in: l.in || 0, out: l.out || dur }];
const rate = p => p.speed || 1, took = p => (p.out - p.in) / rate(p);
export const length = parts => Math.max(MIN / 2, parts.reduce((n, p) => n + took(p), 0));
export function locate(parts, t) { // playback time -> which part, and the moment in the source
  let r = t % length(parts), i = 0; while (i < parts.length - 1 && r >= took(parts[i])) { r -= took(parts[i]); i++; }
  return { i, at: parts[i].in + r * rate(parts[i]), speed: rate(parts[i]) };
}
export function split(parts, t) { // null when the cut would leave a sliver
  const { i, at } = locate(parts, t), p = parts[i]; if (at - p.in < MIN || p.out - at < MIN) return null;
  return [...parts.slice(0, i), { ...p, out: at }, { ...p, in: at }, ...parts.slice(i + 1)];
}
export function pace(parts, i, speed, t) { // part i at another speed, and the playback time that still shows the same moment
  const n = parts.map((p, k) => k === i ? { ...p, speed } : p), at = locate(parts, t); return { parts: n, t: Math.floor(t / length(parts)) * length(n) + n.slice(0, at.i).reduce((s, p) => s + took(p), 0) + (at.at - n[at.i].in) / rate(n[at.i]) };
}
export function spans(parts, t0, t1) { // where a stretch of the source is heard or seen during playback
  const out = []; let from = 0; for (const p of parts) { const a = Math.max(t0, p.in), b = Math.min(t1, p.out); if (b > a) out.push({ t0: from + (a - p.in) / rate(p), t1: from + (b - p.in) / rate(p) }); from += took(p); } return out;
}
export function schedule(parts, dur) { // sound for `dur` seconds, looping like the picture; len is in source seconds
  const out = []; for (let at = 0, i = 0; at < dur - 1e-6; i++) { const p = parts[i % parts.length], len = Math.min(took(p), dur - at); if (len > 0) out.push({ at, offset: p.in, len: len * rate(p), rate: rate(p) }); at += Math.max(len, 1e-3); } return out;
}
// Cameras number the photos of a burst in their names, and the file window hands them over in the order they were clicked.
export const stem = name => name.replace(/\.\w+$/, '').toLowerCase();
export const inOrder = files => [...files].sort((a, b) => stem(a.name).localeCompare(stem(b.name), 'en', { numeric: true }));
// How many entries come before the list starts over.
export function period(list) { const n = list.length; for (let p = 1; p < n; p++) { let i = p; while (i < n && list[i] === list[i - p]) i++; if (i === n) return p; } return n; }
