// Film grain built from layers of crystals, ported from LightCraft (MIT or Apache 2.0) at c383cfd.
// ponytail: size and roughness are LightCraft's defaults, because the app has only an amount. One pattern then serves every photo.
const TAU = 2 * Math.PI, TORI = [1280, 1134], WIDTH = 2.95, SPREAD = Math.hypot(.4, .45), LAYERS = 31;
const mix = x => { x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); return (x ^ x >>> 16) >>> 0; };
const hash = (a, b, c, d) => mix(mix(mix(mix(a ^ 0x9e3779b9) ^ b) ^ Math.imul(c, 0x85ebca6b)) ^ Math.imul(d, 0xc2b2ae35)), unit = h => (h + .5) / 4294967296;
const poly = (c, x) => c.reduce((s, k) => s * x + k, 0);
const A = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], B = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572, 1];
const C = [-.007784894002430293, -.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], D = [.007784695709041462, .3224671290700398, 2.445134137142996, 3.754408661907416, 1];
const quantile = p => { if (p > .97575) return -quantile(1 - p); if (p < .02425) { const q = Math.sqrt(-2 * Math.log(p)); return poly(C, q) / poly(D, q); } const q = p - .5; return poly(A, q * q) * q / poly(B, q * q); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function layer(l, z) { // one crystal shape: a polygon as left and right edges x = a + s * y, in half-pixel units
  const h = k => hash(0, l, k, 0x51ed), n = clamp(Math.round(4.5 + Math.sqrt(-2 * Math.log(unit(h(1)))) * Math.cos(TAU * unit(h(2)))), 3, 8), rot = TAU * unit(h(3)), r = WIDTH * Math.exp(SPREAD * clamp(z, -2.5, 2.5));
  const at = k => { const a = rot + TAU * k / n; return [r * Math.cos(a), r * Math.sin(a)]; }, left = [], right = []; let y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < n; k++) { const [xa, ya] = at(k), [xb, yb] = at(k + 1), s = (xb - xa) / (yb - ya); y0 = Math.min(y0, ya); y1 = Math.max(y1, ya); if (Math.abs(yb - ya) >= 1e-12) (yb > ya ? right : left).push(xa - s * ya, s); }
  return { l, r, left, right, y0, y1, density: Math.LN2 / (.5 * n * r * r * Math.sin(TAU / n)) };
}
function draw(o, t, count, seen) { // adds 1 to every pixel that at least one of this layer's crystals covers
  const { l, r, left, right, y0, y1 } = o, mark = l + 1;
  if (2 * r < 1.5) { for (let y = 0; y < t; y++) { let s = hash(0, l, y, 0xb175); for (let x = 0; x < t; x += 32) { s = s + 0x9e3779b9 >>> 0; const b = mix(s); for (let k = 0; k < 32 && x + k < t; k++) count[y * t + x + k] += b >>> k & 1; } if (Math.ceil(t / 32) % 2) s = s + 0x9e3779b9 >>> 0; } return; }
  const m = clamp(Math.floor(t / Math.max(4 * r, 16)), 1, t), c = t / m, mu = o.density * c * c, cdf = []; for (let k = 1, p = Math.exp(-mu), sum = p; k < 512; k++) { cdf.push(sum); if (sum >= 1 - 1e-12) break; p *= mu / k; sum += p; }
  for (let cy = 0; cy < m; cy++) for (let cx = 0; cx < m; cx++) {
    let s = hash((l << 20) >>> 0, cx, cy, 0xce11); const next = () => mix(s = s + 0x9e3779b9 >>> 0), u = unit(next()); let n = 0; while (n < cdf.length && cdf[n] < u) n++;
    while (n--) {
      let px = (cx + unit(next())) * c, py = (cy + unit(next())) * c; if (r <= 16) { px = Math.floor(px * 16) / 16; py = Math.floor(py * 16) / 16; }
      for (let j = Math.ceil(py + y0 - .5), end = Math.floor(py + y1 - .5); j <= end; j++) {
        const y = j + .5 - py; let a = -Infinity, b = Infinity; for (let k = 0; k < left.length; k += 2) a = Math.max(a, left[k] + left[k + 1] * y); for (let k = 0; k < right.length; k += 2) b = Math.min(b, right[k] + right[k + 1] * y);
        const row = (j < 0 ? j + t : j >= t ? j - t : j) * t; for (let i = Math.ceil(px + a - .5), stop = Math.floor(px + b - .5); i <= stop; i++) { const q = row + (i < 0 ? i + t : i >= t ? i - t : i); if (seen[q] !== mark) { seen[q] = mark; count[q]++; } }
      }
    }
  }
}
let tables; // two summed-area tables, one after the other: any square's grain is then four reads in the shader
export function grainTables() {
  if (tables) return tables;
  const rank = Array.from({ length: LAYERS }, (_, l) => [hash(0, l, 0x5047, 0), l]).sort((a, b) => a[0] - b[0]).map(x => x[1]), layers = Array.from({ length: LAYERS }, (_, l) => layer(l, quantile((rank.indexOf(l) + .5) / LAYERS)));
  let variance = 0; const tori = TORI.map((t, which) => {
    const count = new Uint8Array(t * t), seen = new Uint8Array(t * t); for (const o of layers) if (o.l % 2 === which) draw(o, t, count, seen);
    const mean = count.reduce((s, v) => s + v, 0) / (t * t); let sq = 0; const h = t / 2; for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) { const i = 2 * y * t + 2 * x, q = (count[i] + count[i + 1] + count[i + t] + count[i + t + 1]) / 4 - mean; sq += q * q; }
    variance += sq / (h * h); return { t, count, mean };
  });
  const k = 1 / Math.sqrt(variance), out = new Float32Array(TORI.reduce((s, t) => s + (t + 1) ** 2, 0)); let off = 0;
  for (const { t, count, mean } of tori) { const w = t + 1; let above = new Float64Array(w); for (let y = 1; y <= t; y++) { const row = new Float64Array(w); let sum = 0; for (let x = 1; x <= t; x++) { sum += count[(y - 1) * t + x - 1]; row[x] = above[x] + sum; out[off + y * w + x] = (row[x] - mean * (x * y)) * k; } above = row; } off += w * w; }
  return tables = out;
}
export const GRAIN_SPLIT = (TORI[0] + 1) ** 2, GRAIN_LENGTH = GRAIN_SPLIT + (TORI[1] + 1) ** 2;
// Strength for an amount of 0 to 100, and the size of one output pixel in the pattern.
const lin = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
export const grainOf = (amount, long) => { const levels = clamp(amount, 0, 100) / 100 * Math.exp(2.447 + 1.386 * Math.exp(-25 / 19.88)), foot = 12000 / long; return levels > 0 && foot < 500 ? { k: levels / 255 / ((128 / 255 + .055) / 2.4 * (1 - lin(128 / 255))), foot } : null; };
