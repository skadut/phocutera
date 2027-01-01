// Errors go to logs/errors.log in the data folder (Store.Log in store.go), so someone with a problem can send that file. Nothing is sent by the app.
const MEDIA = /[^\s\\/:"'()]+\.(jpe?g|png|webp|gif|avif|bmp|tiff?|hei[cf]|dng|cr[23]|nef|arw|raf|rw2|orf|mp4|mov|webm|m4v|mkv|mp3|wav|m4a|aac|xmp|photocutera)\b/gi;
const CODE = /[\\/]([\w.-]+\.(?:go|js|dll|exe|json|onnx))$/i, special = /[.*+?^${}()|[\]\\]/g;

// Takes out what belongs to the user: the names given, folders, and names of media files.
export function clean(text, names = []) {
  text = text.replace(/\b[a-z]:[\\/](?!\/)[^\n"':|<>*?]*/gi, m => '[folder]' + (CODE.test(m) ? '/' + CODE.exec(m)[1] : ''));
  for (const n of [...new Set(names)].filter(n => n?.length > 2).sort((a, b) => b.length - a.length)) text = text.replace(RegExp(`(?<![\\p{L}\\p{N}])${n.replace(special, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), '[name]');
  return text.replace(MEDIA, '[file].$1');
}

export function describe(e) {
  if (e?.message == null) return typeof e === 'object' ? JSON.stringify(e) : String(e);
  const s = e.stack || '', head = `${e.name}: ${e.message}`;
  return (s.includes(e.message) ? s : `${head}\n${s}`) + (e.cause ? `\nCause: ${describe(e.cause)}` : '');
}

// The same error again within a minute is only counted, so an error in every frame cannot fill the file.
export function limiter(cap = 300) {
  const seen = new Map();
  return (key, now, again = true) => {
    const s = seen.get(key); if (s && now - s.at < 6e4) { if (again) s.more++; return null; }
    if (--cap < 0) return null; seen.set(key, { at: now, more: 0 }); return s?.more ? `Happened ${s.more} more times since the last entry\n` : '';
  };
}

const did = []; export const note = t => { did.push(t); if (did.length > 10) did.shift(); };
let shown = '', send = null, where = () => ({ names: [], state: '' }); const pass = limiter();

export function report(args, again = true) {
  if (!send) return; const e = args.find(a => a?.message != null), key = e ? String(e.message) : args.join(' ');
  if (/ResizeObserver loop/.test(key)) return; const more = pass(key, Date.now(), again); if (more == null) return;
  let w; try { w = where(); } catch (x) { w = { names: [], state: 'unknown, ' + x.message }; }
  send(clean(`${more}${args.map(describe).join(' ')}\nBefore: ${did.join(' > ')}`, w.names) + `\nState: ${w.state === shown ? 'as in the entry above' : shown = w.state}`);
}

// native.log writes one entry. at() returns { names, state }: what to leave out, and what was open.
export function watch(log, at) {
  where = at; let last = Promise.resolve(), first = true;
  send = t => { last = last.then(async () => { if (first) { first = false; t += '\n' + await system(); } await log(t); }).catch(() => { }); };
  const old = console.error; console.error = (...a) => { old.apply(console, a); report(a); };
  addEventListener('error', e => report([e.error ?? `${e.message} ${e.filename}:${e.lineno}`])); addEventListener('unhandledrejection', e => report([e.reason]));
  addEventListener('click', e => { const b = e.target.closest?.('#app button, #dlg button'); if (b) note((b.getAttribute('aria-label') || b.textContent).trim().slice(0, 40)); }, true);
}

export async function system() {
  let gpu = 'no WebGL', os = ''; const n = navigator;
  try { const gl = document.createElement('canvas').getContext('webgl2'), x = gl.getExtension('WEBGL_debug_renderer_info'); gpu = `${gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)}, largest texture ${gl.getParameter(gl.MAX_TEXTURE_SIZE)}`; gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { }
  try { const u = await n.userAgentData.getHighEntropyValues(['platformVersion', 'uaFullVersion', 'architecture']); os = `Windows ${u.platformVersion} ${u.architecture}, web view ${u.uaFullVersion}`; } catch { os = n.userAgent; }
  return `System: ${os}\nGraphics: ${gpu}, WebGPU ${n.gpu ? 'yes' : 'no'}\nScreen: ${screen.width} x ${screen.height} at ${devicePixelRatio}, memory ${n.deviceMemory ?? '?'} GB or more, ${n.hardwareConcurrency} threads`;
}
