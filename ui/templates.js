// Start layouts. Sizes come from W and H; frames stay empty until a photo is dropped in.
const bgs = (...c) => c.map(bg => ({ bg }));
const img = o => ({ type: 'image', name: 'Frame', zoom: 1, cx: .5, cy: .5, ...o });
const shp = o => ({ type: 'shape', shape: 'square', name: 'Shape', ...o });
const txt = o => ({ type: 'text', name: 'Text', font: 'Instrument Sans', weight: 600, fill: '#16161a', align: 'left', lead: 1.15, ...o });
const edge = (m, color) => ({ w: m * .018, color, style: 'solid', pos: 'inside' });

export const TEMPLATES = [
  { name: 'Full frame', make: (W, H) => {
    const m = Math.min(W, H), b = H * .82, s = m * .075, p = m * .06;
    return { slides: bgs('#16161a'), layers: [
      img({ x: 0, y: 0, w: W, h: b }),
      shp({ name: 'Band', x: 0, y: b, w: W, h: H - b, fill: '#f5f5f2' }),
      txt({ name: 'Title', text: 'Your title', font: 'Archivo Black', weight: 400, size: s, x: p, y: b + (H - b - s * 1.15) / 2, w: W - 2 * p }),
    ] };
  } },
  { name: 'Print', make: (W, H) => {
    const m = Math.min(W, H), p = W * .08, s = m * .042;
    return { slides: bgs('#ffffff'), layers: [
      img({ x: p, y: p, w: W - 2 * p, h: H * .74 - p }),
      txt({ name: 'Caption', text: 'Write a caption', weight: 500, size: s, x: p, y: H - p - s * 1.15, w: W - 2 * p }),
    ] };
  } },
  { name: 'Pair', make: (W, H) => {
    const m = Math.min(W, H), p = W * .06, g = W * .03, b = H * .78, w = (W - 2 * p - g) / 2, s = m * .085;
    return { slides: bgs('#16352b'), layers: [
      img({ x: p, y: p, w, h: b - p }),
      img({ x: p + w + g, y: p, w, h: b - p }),
      txt({ name: 'Title', text: 'Your title', font: 'DM Serif Display', weight: 400, lead: 1.05, size: s, fill: '#f5f5f2', x: p, y: b + (H - b - s * 1.05) / 2, w: W - 2 * p }),
    ] };
  } },
  { name: 'Panorama', make: (W, H) => {
    const m = Math.min(W, H), p = m * .06, b = H * .8, s = m * .07;
    return { slides: bgs('#e6e8e6', '#e6e8e6', '#e6e8e6'), layers: [
      img({ x: p, y: p, w: 3 * W - 2 * p, h: b - p }),
      txt({ name: 'Title', text: 'Your title', font: 'Playfair Display', weight: 700, size: s, fill: '#16201c', x: p, y: b + (H - b - s * 1.15) / 2, w: W - 2 * p }),
    ] };
  } },
  { name: 'Matchday', make: (W, H) => {
    const m = Math.min(W, H), s = m * .17, y = H * .1, cy = y + s, D = Math.min(m * .86, 2 * cy), fw = W * 1.2, ww = m * .5;
    return { slides: bgs('#1f4fd1', '#1f4fd1', '#179a4a'), layers: [
      shp({ name: 'Sun', shape: 'circle', x: (W - D) / 2, y: cy - D / 2, w: D, h: D, fill: '#ffd23f' }),
      txt({ name: 'Title', text: 'Your\ntitle', font: 'Anton', weight: 400, upper: true, size: s, lead: 1, fill: '#1f4fd1', align: 'center', x: W * .1, y, w: W * .8 }),
      img({ name: 'Tilted frame', x: W - fw / 2, y: H * .5, w: fw, h: H * .42, rot: -3, border: edge(m, '#ffffff') }),
      txt({ name: 'Line', text: 'Your line', font: 'DM Serif Display', weight: 400, size: m * .09, lead: 1.05, fill: '#ffffff', align: 'center', x: 2 * W + W * .1, y: H * .1, w: W * .8 }),
      img({ name: 'Window', mask: 'window', x: 2 * W + (W - ww) / 2, y: H * .36, w: ww, h: H * .6 }),
    ] };
  } },
  { name: 'Story', make: (W, H) => {
    const m = Math.min(W, H), p = W * .08, t = H * .06, r = m * .05, rr = m * .04, cw = W * .45, g = m * .03, hf = (H - 2 * t - 2 * g) / 3, s = m * .045, ink = '#16201c', gap = W * .05;
    return { slides: bgs('#dfe5e2', '#dfe5e2'), layers: [
      img({ x: p, y: t, w: W - 2 * p, h: H * .62, radius: [r, r, r, r] }),
      txt({ name: 'Heading', text: 'Your heading', font: 'DM Serif Display', weight: 400, size: m * .09, lead: 1.05, fill: ink, x: p, y: H * .68 + m * .04, w: W - 2 * p }),
      ...[0, 1, 2].flatMap(i => [
        img({ x: W + p, y: t + i * (hf + g), w: cw, h: hf, radius: [rr, rr, rr, rr] }),
        txt({ name: 'Caption', text: 'Write a caption', size: s, fill: ink, x: W + p + cw + gap, y: t + i * (hf + g) + (hf - s * 1.15) / 2, w: W - 2 * p - cw - gap }),
      ]),
    ] };
  } },
];
