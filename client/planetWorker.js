// Planet surface, cloud and city-light textures, generated off the main thread.
// Each planet costs roughly a second of noise evaluation; doing that inline froze the view whenever
// warp carried us into a new system.
import { hash3 } from '/shared/galaxy.js';

function noise3(seed) {
  const h = (x, y, z) => hash3(x * 73856093 ^ seed, y * 19349663, z * 83492791) / 4294967296;
  const s = t => t * t * (3 - 2 * t);
  return (x, y, z) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), u = s(x - xi), v = s(y - yi), w = s(z - zi);
    const L = (a, b, t) => a + (b - a) * t;
    return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
      L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
  };
}
const fbm = (n, x, y, z, oct = 4) => { let v = 0, a = 1, f = 1, t = 0; for (let o = 0; o < oct; o++) { v += n(x * f, y * f, z * f) * a; t += a; a *= 0.5; f *= 2.07; } return v / t; };
const hexRGB = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
function palAt(pal, t) {
  for (let i = 1; i < pal.length; i++) if (t <= pal[i][0]) {
    const a = hexRGB(pal[i - 1][1]), b = hexRGB(pal[i][1]), k = (t - pal[i - 1][0]) / (pal[i][0] - pal[i - 1][0] || 1);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  }
  return hexRGB(pal[pal.length - 1][1]);
}

self.onmessage = ({ data: { id, seed, type, tint, inhabited, pal, W, H } }) => {
  const n = noise3(seed), hue = tint * 0.5 - 0.25;
  const map = new Uint8ClampedArray(W * H * 4);
  const clouds = ['terran', 'ocean', 'jungle', 'ice'].includes(type) ? new Uint8ClampedArray(W * H * 4) : null;
  const lights = inhabited ? new Uint8ClampedArray(W * H * 4) : null;
  for (let y = 0; y < H; y++) {
    const lat = (y / H - 0.5) * Math.PI;
    for (let x = 0; x < W; x++) {
      const lon = x / W * Math.PI * 2, cx = Math.cos(lat) * Math.cos(lon), cy = Math.sin(lat), cz = Math.cos(lat) * Math.sin(lon);
      let v;
      if (type === 'gas') v = (Math.sin(cy * 16 + fbm(n, cx * 2, cy * 7, cz * 2, 3) * 6) * 0.5 + 0.5) * 0.7 + n(cx * 6, cy * 6, cz * 6) * 0.3;
      else { v = fbm(n, cx * 1.7 + 9, cy * 1.7 + 3, cz * 1.7, 5); v = Math.min(1, Math.max(0, (v - 0.5) * 2 + 0.5)); }
      if ((type === 'terran' || type === 'ocean') && Math.abs(cy) > 0.9) v = 1;
      let [r, g, b] = palAt(pal, v);
      if (type === 'gas') { r += hue * 90; b -= hue * 90; }
      const i = (y * W + x) * 4; map[i] = r; map[i + 1] = g; map[i + 2] = b; map[i + 3] = 255;
      if (clouds) { const c = fbm(n, cx * 3 + 40, cy * 5, cz * 3, 4), a = Math.max(0, (c - 0.52) * 4); clouds[i] = clouds[i + 1] = clouds[i + 2] = 255; clouds[i + 3] = Math.min(230, a * 255); }
      if (lights) { const land = v > 0.52 && v < 0.85, city = n(cx * 40, cy * 40, cz * 40), on = land && city > 0.62 ? (city - 0.62) * 6 : 0; lights[i] = 255 * on; lights[i + 1] = 190 * on; lights[i + 2] = 110 * on; lights[i + 3] = 255; }
    }
  }
  const out = [map, clouds, lights].filter(Boolean).map(a => a.buffer);
  self.postMessage({ id, W, H, map, clouds, lights }, out);
};
