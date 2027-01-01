import test from 'node:test';
import assert from 'node:assert/strict';
import { partsOf, length, locate, split, pace, spans, schedule, inOrder, period } from './clips.js';
import { readPreset, writePreset } from './preset.js';
import { newMask, toMasks, active, handles, move, labOf } from './masks.js';
import { autoWhite, whiteBalance, colourOps, mixerStage, gradingStage } from './engine/colour.js';
import { fitSize, gapSpots, equalGaps, covers, halves, land } from './snap.js';
import { clean, describe, limiter } from './report.js';
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);

test('parts play back to back and loop', () => {
  assert.deepEqual(partsOf({ in: 1 }, 9), [{ in: 1, out: 9 }]);
  const p = [{ in: 10, out: 12 }, { in: 3, out: 4 }]; near(length(p), 3);
  assert.deepEqual(locate(p, 0), { i: 0, at: 10, speed: 1 }); assert.deepEqual(locate(p, 2.5), { i: 1, at: 3.5, speed: 1 }); near(locate(p, 3.5).at, 10.5);
});
test('a split keeps every frame in place', () => {
  const p = [{ in: 2, out: 8 }], q = split(p, 2.5); assert.deepEqual(q, [{ in: 2, out: 4.5 }, { in: 4.5, out: 8 }]);
  for (let t = 0; t < 6; t += .1) near(locate(p, t).at, locate(q, t).at); assert.equal(split(p, .02), null);
});
test('captions follow reordered parts, and vanish with deleted ones', () => {
  const p = [{ in: 5, out: 7 }, { in: 0, out: 2 }]; assert.deepEqual(spans(p, 1, 6), [{ t0: 0, t1: 1 }, { t0: 3, t1: 4 }]); assert.deepEqual(spans(p, 3, 4), []);
});
test('sound covers the whole length', () => {
  const s = schedule([{ in: 5, out: 7 }, { in: 0, out: 1 }], 4); assert.deepEqual(s, [{ at: 0, offset: 5, len: 2, rate: 1 }, { at: 2, offset: 0, len: 1, rate: 1 }, { at: 3, offset: 5, len: 1, rate: 1 }]);
});
test('only masks that change something reach the engine', () => {
  const m = newMask('brush'); assert.equal(active(m), false); m.adj.exposure = 1; assert.equal(active(m), false); m.strokes.push({ pts: [.1, .2, .3, .4], size: .05, feather: 50 });
  const [o] = toMasks([m]); assert.deepEqual(o.components[0].shape.strokes[0].points, [{ x: .1, y: .2 }, { x: .3, y: .4 }]); assert.equal(o.adjust.exposure, 1); assert.equal(o.on_photo, true);
  assert.equal(toMasks([{ ...m, on: false }]).length, 0); assert.equal(newMask('tone', [m]).id, 2);
});
test('grey has no hue, and dragging a handle keeps the centre', () => {
  const [, a, b] = labOf([128, 128, 128]); near(a, 0, 1e-3); near(b, 0, 1e-3);
  const m = newMask('radial'), was = structuredClone(m); move(m, 'rx', handles(m, 400, 200).rx, [360, 100], 400, 200, was); near(m.rx, .4); assert.deepEqual(m.c, was.c);
  move(m, null, [0, 0], [40, 20], 400, 200, was); near(m.c[0], .6); near(m.c[1], .6);
});
test('a slow part takes longer, and picture, sound and captions agree', () => {
  const p = [{ in: 0, out: 2 }, { in: 2, out: 4, speed: .5 }, { in: 4, out: 5 }]; near(length(p), 7);
  assert.deepEqual(locate(p, 4), { i: 1, at: 3, speed: .5 }); near(locate(p, 6.5).at, 4.5); assert.deepEqual(spans(p, 3, 4), [{ t0: 4, t1: 6 }]);
  assert.deepEqual(schedule(p, 7)[1], { at: 2, offset: 2, len: 2, rate: .5 }); assert.deepEqual(split(p, 4).slice(1, 3), [{ in: 2, out: 3, speed: .5 }, { in: 3, out: 4, speed: .5 }]);
});
test('another speed keeps the picture that is on screen', () => {
  const p = [{ in: 0, out: 2 }, { in: 2, out: 4 }], a = pace(p, 0, .5, 1), b = pace(p, 0, 2, 3); near(a.t, 2); near(length(a.parts), 6); near(b.t, 2); near(locate(b.parts, b.t).at, 3); near(locate(a.parts, pace(p, 0, .5, 5).t).at, 1); assert.equal(p[0].speed, undefined);
});
test('a Lightroom preset is read, and written back the same', () => {
  assert.equal(readPreset(writePreset('', { exposure: 1 }), 'Site.com-Moody_02.xmp').name, 'Moody_02');
  const d = { exposure: .5, contrast: -23, temp: 9.1, tint: -4, sharpen: 40, balance: -10, mix: { green: { hue: -37, sat: -39, lum: 100 } }, wheels: { highlights: { hue: 17, sat: 20, lum: 0 } }, blending: 100, curve: { master: [[0, .1], [.4, .4], [1, .9]] } }, x = writePreset('A & "B"', d), r = readPreset(x), again = JSON.parse(JSON.stringify(r.dev), (k, v) => typeof v === 'number' ? Math.round(v * 100) / 100 : v);
  assert.equal(r.name, 'A & "B"'); assert.deepEqual(r.left, []); assert.deepEqual(again, d);
  const put = s => x.replace('crs:PresetType', `${s} crs:PresetType`).replace(/crs:(WhiteBalance|IncrementalT\w+)="[^"]*"/g, ''); assert.deepEqual(readPreset(put('crs:Temperature="4000" crs:RedHue="+5"')).left, ['white balance', 'camera calibration']);
  assert.equal(readPreset(put('crs:ParametricShadows="+40"')).dev.curve.master.length, 13); assert.throws(() => readPreset('<html>')); assert.throws(() => readPreset('camera-raw-settings'));
});
test('automatic white balance removes a cast, and neutral settings change nothing', () => {
  for (const cast of [[.30, .22, .12], [.14, .2, .32], [.2, .2, .2]]) {
    const wb = autoWhite(Float32Array.from({ length: 300 }, (_, i) => cast[i % 3] * (1 + (i / 3 | 0) / 100))), m = whiteBalance({ wb: { mode: 'custom', ...wb } }) || [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const c = [0, 3, 6].map(r => m[r] * cast[0] + m[r + 1] * cast[1] + m[r + 2] * cast[2]); assert.ok(Math.max(...c) / Math.min(...c) < 1.03, `${cast} became ${c}`);
  }
  assert.equal(whiteBalance({ wb: { mode: 'custom', temp: 6500, tint: 0 } }), null); assert.equal(colourOps({}).identity, true); assert.equal(mixerStage({}), null); assert.equal(gradingStage({}), null);
});
test('burst photos play in the order they were taken', () => {
  const names = l => inOrder(l.map(name => ({ name }))).map(f => f.name);
  assert.deepEqual(names(['IMG_10.JPG', 'IMG_9.jpg', 'IMG_11.jpg']), ['IMG_9.jpg', 'IMG_10.JPG', 'IMG_11.jpg']); assert.deepEqual(names(['a(2).jpg', 'a(10).jpg', 'a.jpg']), ['a.jpg', 'a(2).jpg', 'a(10).jpg']);
});
test('a burst that repeats is known by its few pictures', () => {
  assert.equal(period([5, 7, 9, 5, 7, 9, 5]), 3); assert.equal(period([5, 7, 9]), 3); assert.equal(period([5, 5, 7, 5, 5, 7]), 3);
});
test('a resize snaps its moving edge to a line, and the other side stays put', () => {
  const o = { x: 100, y: 50, w: 200, h: 100 }, xs = [0, 400, 800], ys = [0, 300];
  assert.deepEqual(fitSize(o, 1, 0, 304, 100, false, xs, ys, 8), { w: 300, h: 100, guides: [['x', 400]] });
  const left = fitSize(o, -1, 0, 296, 100, false, xs, ys, 8); assert.deepEqual(left, { w: 300, h: 100, guides: [['x', 0]] }); assert.equal(o.x + o.w - left.w, 0);
  const corner = fitSize(o, 1, 1, 304, 152, true, xs, ys, 8); near(corner.w, 300); near(corner.h / corner.w, .5); assert.equal(o.x + corner.w, 400); assert.deepEqual(corner.guides, [['x', 400]]);
  assert.deepEqual(fitSize(o, 1, 1, 250, 130, true, xs, ys, 8), { w: 250, h: 130, guides: [] });
});
test('a box that leaves the same gap to the page edge as a photo above it marks both gaps', () => {
  const page = { x: 0, y: 0, w: 600, h: 800 }, A = { x: 80, y: 42, w: 400, h: 100 }, B = { x: 80, y: 558, w: 400, h: 200 };
  assert.deepEqual(equalGaps(B, [A], page), [{ axis: 'y', from: 758, to: 800, at: 280 }, { axis: 'y', from: 0, to: 42, at: 280 }]);
  assert.deepEqual(gapSpots(B, [A], page).y, { lead: [184], trail: [758], mid: [471], opp: { lead: 184, trail: 384 } });
});
test('photos in a column with equal spacing mark the equal gaps', () => {
  const page = { x: 0, y: 0, w: 600, h: 800 }, A = { x: 80, y: 42, w: 400, h: 100 }, B = { x: 80, y: 242, w: 400, h: 100 }, C = { x: 80, y: 442, w: 400, h: 100 };
  assert.deepEqual(equalGaps(B, [A, C], page), [{ axis: 'y', from: 142, to: 242, at: 280 }, { axis: 'y', from: 342, to: 442, at: 280 }]);
  assert.deepEqual(gapSpots(B, [A, C], page).y, { lead: [184, 400], trail: [400, 184], mid: [292], opp: { lead: 242, trail: 342 } });
});
test('a background photo that holds the box, and a photo in another column, are ignored', () => {
  const page = { x: 0, y: 0, w: 600, h: 800 }, A = { x: 80, y: 42, w: 400, h: 100 }, B = { x: 80, y: 242, w: 400, h: 100 }, C = { x: 80, y: 442, w: 400, h: 100 };
  const bg = { x: 0, y: 0, w: 600, h: 800 }, D = { x: 500, y: 0, w: 80, h: 100 };
  assert.deepEqual(gapSpots(B, [A, C, bg], page), gapSpots(B, [A, C], page));
  assert.deepEqual(gapSpots(B, [A, C, D], page), gapSpots(B, [A, C], page));
  assert.deepEqual(equalGaps(B, [A, C, bg, D], page), equalGaps(B, [A, C], page));
});
test('overlapping photos give no negative gaps', () => {
  const page = { x: 0, y: 0, w: 600, h: 800 }, A = { x: 80, y: 42, w: 400, h: 100 }, E = { x: 80, y: 120, w: 400, h: 100 }, B = { x: 80, y: 558, w: 400, h: 200 };
  assert.deepEqual(gapSpots(B, [A, E], page).y, { lead: [262], trail: [758], mid: [510], opp: { lead: 262, trail: 462 } });
});
test('a resize that moves the top edge to the opp position makes both gaps equal', () => {
  const page = { x: 0, y: 0, w: 600, h: 800 }, A = { x: 80, y: 42, w: 400, h: 100 }, B = { x: 80, y: 558, w: 400, h: 200 }, y = gapSpots(B, [A], page).y.opp.lead;
  assert.equal(y, 184);
  assert.deepEqual(equalGaps({ ...B, y, h: 758 - y }, [A], page), [{ axis: 'y', from: 142, to: 184, at: 280 }, { axis: 'y', from: 758, to: 800, at: 280 }, { axis: 'y', from: 0, to: 42, at: 280 }]);
});
test('gaps that match nothing give no segments', () => {
  const page = { x: 0, y: 0, w: 600, h: 800 }, A = { x: 80, y: 42, w: 400, h: 100 };
  assert.deepEqual(equalGaps({ x: 80, y: 300, w: 400, h: 100 }, [A], page), []);
  const all = equalGaps({ x: 80, y: 300, w: 400, h: 100 }, [A], page, .5, true); // the keyboard asks for all of them
  assert.deepEqual(all.map(g => [g.axis, g.to - g.from, g.off]), [['x', 80, true], ['x', 120, true], ['y', 158, true], ['y', 400, true]]);
});
test('a box centred alone on the page has equal gaps on both axes', () => {
  assert.deepEqual(equalGaps({ x: 100, y: 300, w: 400, h: 200 }, [], { x: 0, y: 0, w: 600, h: 800 }), [{ axis: 'x', from: 0, to: 100, at: 400 }, { axis: 'x', from: 500, to: 600, at: 400 }, { axis: 'y', from: 0, to: 300, at: 300 }, { axis: 'y', from: 500, to: 800, at: 300 }]);
});

test('the error log leaves out names, folders and media files, and counts repeats', () => {
  assert.equal(clean('open C:\\Users\\Ann Lee\\My trip\\a.jpg: Access is denied.'), 'open [folder]: Access is denied.');
  assert.equal(clean('\tD:/work/app/main.go:30 +0x1d'), '\t[folder]/main.go:30 +0x1d');
  assert.equal(clean('at draw (http://mygo.localhost/motion.js:12:5)'), 'at draw (http://mygo.localhost/motion.js:12:5)');
  assert.equal(clean('Could not save Trip (1).jpg, DSC_1.NEF, Trips', ['Trip (1)', 'ab']), 'Could not save [file].jpg, [file].NEF, Trips');
  assert.match(describe(Error('no', { cause: Error('deep') })), /^Error: no[^]*Cause: Error: deep/); assert.equal(describe('plain'), 'plain');
  const pass = limiter(3); assert.equal(pass('a', 0), ''); assert.equal(pass('a', 1), null); assert.equal(pass('a', 2, false), null); assert.match(pass('a', 7e4), /1 more/); assert.equal(pass('b', 7e4), ''); assert.equal(pass('c', 7e4), null);
});

test('a slide has a video only when the video really lies on it', () => {
  const on = l => [0, 1, 2, 3].filter(i => covers(l, i, 1080));
  assert.deepEqual(on({ x: 1080, w: 1080, h: 600 }), [1]); assert.deepEqual(on({ x: 1076, w: 1088, h: 600 }), [1]);
  assert.deepEqual(on({ x: 900, w: 1080, h: 600 }), [0, 1]); assert.deepEqual(on({ x: 1300, w: 640, h: 2000, rot: 90 }), [0, 1, 2]);
});

test('arrow keys stop on a line once and then go on', () => {
  near(land([-3.73, 540, 1083.73], [0, 1080], 1), 1); near(land([-.73, 540], [0, 1080], 1), .73); near(land([0, 540], [0, 1080], 1), 1);
  near(land([4, 540], [0], -10), -4); near(land([0], [0], -10), -10); near(land([1e-13], [0], -1), -1);
  const [a, b] = halves({ w: 200, h: 100, rot: 90 }); near(a, 50); near(b, 100);
});
