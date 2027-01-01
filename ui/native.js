// Connects the interface to the Windows program (bridge.go). In a normal browser there is no window.pc, and files are saved as downloads.
if (window.mygo) {
  const post = async (name, body = '', q = {}) => { const r = await fetch(`/pc/${name}?${new URLSearchParams(q)}`, { method: 'POST', body }); if (!r.ok) throw Error((await r.text()).trim(), { cause: `pc/${name} ${q.kind || ''} ${q.job || ''}`.trim() }); return r; };
  const get = (...a) => post(...a).then(r => r.json()), bytes = (...a) => post(...a).then(async r => new Uint8Array(await r.arrayBuffer()));
  const PART = 32 << 20; // the same as part in bridge.go
  const send = async (name, data, q) => { const u = new Uint8Array(data), up = crypto.randomUUID(); for (let at = 0; at === 0 || at < u.length; at += PART) await post(name, u.subarray(at, at + PART), { ...q, up, first: !at, last: at + PART >= u.length }); return true; };
  const load = async q => { const parts = []; let n; do parts.push(n = await bytes('loadAsset', '', { ...q, at: parts.length * PART })); while (n.length === PART); return new Blob(parts); };
  const JOBS = {
    matte: async (q, a) => ({ alpha: await bytes('ai', a.rgba, q) }),
    vmatte: async (q, a) => ({ alpha: await bytes('ai', a.rgba, { ...q, w: a.w, h: a.h, reset: !!a.reset }) }),
    pick: async (q, a) => ({ alpha: await bytes('ai', a.rgba, { ...q, w: a.w, h: a.h, x: a.x, y: a.y }) }),
    fill: async (q, a) => { const b = new Uint8Array(a.rgba.length + a.mask.length); b.set(a.rgba); b.set(a.mask, a.rgba.length); return { rgba: await bytes('ai', b, q) }; },
    transcribe: async (q, a) => ({ lines: await get('ai', a.samples, { ...q, language: a.language }) }),
  };
  window.pc = {
    saveAsset: (id, ext, buf) => send('saveAsset', buf, { id, ext }), loadAsset: (id, ext) => load({ id, ext }), cleanMedia: keep => get('cleanMedia', JSON.stringify(keep)),
    saveProject: (id, json, thumb) => get('saveProject', JSON.stringify({ json, thumb }), { id }), loadProject: id => get('loadProject', '', { id }), deleteProject: id => get('deleteProject', '', { id }), listProjects: () => get('listProjects'),
    version: () => get('version'), log: text => get('log', text), readLog: () => get('readLog'), openIssue: () => get('openIssue'), loadStickers: () => get('loadStickers'), saveStickers: json => get('saveStickers', JSON.stringify(json)), loadPresets: () => get('loadPresets'), savePresets: json => get('savePresets', JSON.stringify(json)),
    exportFiles: async files => { if (!await get('exportTo', JSON.stringify(files.map(f => f.name)))) return false; for (const [i, f] of files.entries()) await send('exportFile', f.data, { i }); return get('exportDone'); },
    saveFile: async (id, name, busy) => { if (!await get('exportTo', JSON.stringify([name]))) return false; busy(); await get('exportProject', '', { id }); return get('exportDone'); },
    openFile: async busy => { if (!await get('chooseProject')) return null; busy(); return get('openProject'); },
    hasPack: id => get('hasPack', '', { id }), getPack: id => get('getPack', '', { id }), onPack: f => window.mygo.on('pack', f),
    ai: (kind, job, args) => JOBS[job]({ kind, job }, args),
  };
}
