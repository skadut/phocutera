// Runs the colour engine apart from the interface. One photo stays loaded, so moving a slider only renders again.
import { createEngine } from './engine.js';
let engine, key; const queue = [];
async function next() {
  const m = queue[0];
  try {
    if (!engine || (await engine).lost) { key = ''; engine = createEngine(); engine.catch(() => { engine = null; }); }
    const e = await engine; if (m.pixels) { key = ''; await e.load(new Uint8Array(m.pixels), m.w, m.h, m.native); key = m.key; }
    if (key !== m.key) postMessage({ id: m.id, need: true });
    else { const t = performance.now(), r = await e.render(m.settings, m.draft); postMessage({ id: m.id, w: r.w, h: r.h, out: r.out.buffer, ms: performance.now() - t }, [r.out.buffer]); }
  } catch (e) { key = ''; postMessage({ id: m.id, error: e.message }); }
  queue.shift(); if (queue.length) next();
}
onmessage = ({ data }) => { if (queue.push(data) === 1) next(); };
