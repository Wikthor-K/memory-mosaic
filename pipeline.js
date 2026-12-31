/* Memory Mosaic pipeline — colour extraction + arrangement.
   Same math as gen/generate.py, ported to JS so the mosaic can be generated
   entirely in the browser (photos never leave the device).
   Runs as window.Pipeline in the browser and module.exports in Node (tests). */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Pipeline = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const D = 6 / 29;

  function srgbToLab(r, g, b) {
    const lin = (c) => {
      c /= 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    const R = lin(r), G = lin(g), B = lin(b);
    const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
    const Y = 0.2126729 * R + 0.7151522 * G + 0.0721750 * B;
    const Z = (0.0193339 * R + 0.1191920 * G + 0.9503041 * B) / 1.08883;
    const f = (t) => (t > D * D * D ? Math.cbrt(t) : t / (3 * D * D) + 4 / 29);
    const fx = f(X), fy = f(Y), fz = f(Z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }

  function labToSrgb(L, a, b) {
    const fy = (L + 16) / 116;
    const fx = fy + a / 500;
    const fz = fy - b / 200;
    const inv = (f) => (f * f * f > D * D * D ? f * f * f : 3 * D * D * (f - 4 / 29));
    const X = inv(fx) * 0.95047, Y = inv(fy), Z = inv(fz) * 1.08883;
    const r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
    const g = -0.969266 * X + 1.876011 * Y + 0.041556 * Z;
    const bl = 0.0556434 * X - 0.204026 * Y + 1.0572252 * Z;
    const gam = (c) => {
      c = Math.min(1, Math.max(0, c));
      return (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255;
    };
    return [gam(r), gam(g), gam(bl)];
  }

  function hexOf(rgb) {
    return '#' + rgb.map((v) =>
      Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')
    ).join('');
  }

  function dist2(a, b) {
    const dx = a[0] - b[0], dy = a[1] - b[1], dz = a[2] - b[2];
    return dx * dx + dy * dy + dz * dz;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function kmeans(points, k, seed) {
    const rng = mulberry32(seed == null ? 42 : seed);
    const n = points.length;
    const centers = [points[Math.floor(rng() * n)]];
    let d2 = points.map((p) => dist2(p, centers[0]));
    for (let j = 1; j < k; j++) {
      const total = d2.reduce((s, v) => s + v, 0);
      let r = rng() * total, idx = n - 1;
      for (let i = 0; i < n; i++) { r -= d2[i]; if (r <= 0) { idx = i; break; } }
      centers.push(points[idx]);
      d2 = d2.map((d, i) => Math.min(d, dist2(points[i], points[idx])));
    }
    let labels = new Array(n).fill(-1);
    for (let iter = 0; iter < 30; iter++) {
      const newLabels = points.map((p) => {
        let best = 0, bd = Infinity;
        for (let j = 0; j < k; j++) {
          const d = dist2(p, centers[j]);
          if (d < bd) { bd = d; best = j; }
        }
        return best;
      });
      const changed = newLabels.some((v, i) => v !== labels[i]);
      labels = newLabels;
      if (!changed && iter > 0) break;
      for (let j = 0; j < k; j++) {
        let sx = 0, sy = 0, sz = 0, c = 0;
        for (let i = 0; i < n; i++) {
          if (labels[i] === j) { sx += points[i][0]; sy += points[i][1]; sz += points[i][2]; c++; }
        }
        if (c > 0) centers[j] = [sx / c, sy / c, sz / c];
      }
    }
    return { centers, labels };
  }

  function sample(pixels, max) {
    if (pixels.length <= max) return pixels;
    const out = [];
    const step = pixels.length / max;
    for (let i = 0; i < max; i++) out.push(pixels[Math.floor(i * step)]);
    return out;
  }

  function round2(v) { return Math.round(v * 100) / 100; }

  // pixels: array of [r,g,b] 0..255 -> { kmeans, saturated, average } each {hex, rgb, lab}
  function extractPalette(pixels) {
    const raw = sample(pixels, 8000);
    const labs = raw.map((p) => srgbToLab(p[0], p[1], p[2]));
    const { centers, labels } = kmeans(labs, 5, 42);
    const counts = [0, 0, 0, 0, 0];
    for (const l of labels) counts[l]++;
    let dom = 0;
    for (let j = 1; j < 5; j++) if (counts[j] > counts[dom]) dom = j;
    let sat = 0;
    for (let j = 1; j < 5; j++) {
      if (Math.hypot(centers[j][1], centers[j][2]) > Math.hypot(centers[sat][1], centers[sat][2])) sat = j;
    }
    let sr = 0, sg = 0, sb = 0;
    for (const p of raw) { sr += p[0]; sg += p[1]; sb += p[2]; }
    const avg = [sr / raw.length, sg / raw.length, sb / raw.length];
    const fromLab = (lab) => {
      const rgb = labToSrgb(lab[0], lab[1], lab[2]);
      return { hex: hexOf(rgb), rgb: rgb.map((v) => Math.round(v)), lab: lab.map(round2) };
    };
    const avgLab = srgbToLab(avg[0], avg[1], avg[2]);
    return {
      kmeans: fromLab(centers[dom]),
      saturated: fromLab(centers[sat]),
      average: { hex: hexOf(avg), rgb: avg.map((v) => Math.round(v)), lab: avgLab.map(round2) },
    };
  }

  // Automatic columns: upright like a phone and nearly square, or a little taller if that leaves
  // fewer gaps at the end. wide: the same turned on its side, for wide screens.
  function gridDims(n, cols, wide) {
    if (!cols || cols <= 0) {
      const rows = (c) => Math.ceil(n / c);
      cols = Math.ceil(Math.sqrt(n)) || 1;
      if (rows(cols) < cols && cols > 1) cols--;
      for (let c = cols - 1; c > 0 && rows(c) / c <= 1.6; c--) if (rows(c) * c < rows(cols) * cols) cols = c;
      if (wide) cols = rows(cols) || 1;
    }
    return [cols, Math.ceil(n / cols)];
  }

  function hueOf(lab) {
    return ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360;
  }

  // photos: [{palette, ...anything}] -> {tiles, cols, rows}; a tile is its photo plus colour and place
  // opts: {color: 'kmeans'|'saturated'|'average', arrangement: 'chrono'|'colorflow', cols}
  function buildTiles(photos, opts) {
    const color = opts.color || 'kmeans';
    const arrangement = opts.arrangement || 'chrono';
    const n = photos.length;
    const dims = gridDims(n, opts.cols);
    const cols = dims[0], rows = dims[1];
    let order;
    if (arrangement === 'colorflow') {
      order = photos.map((_, i) => i).sort((a, b) =>
        hueOf(photos[a].palette[color].lab) - hueOf(photos[b].palette[color].lab));
    } else {
      order = photos.map((_, i) => i);
    }
    const pos = new Array(n);
    order.forEach((pidx, i) => {
      const r = Math.floor(i / cols);
      const c0 = i % cols;
      const c = arrangement === 'colorflow' && r % 2 === 1 ? cols - 1 - c0 : c0;
      pos[pidx] = [r, c];
    });
    const tiles = photos.map((p, i) => {
      const pal = p.palette[color];
      const rc = pos[i];
      return Object.assign({}, p, { hex: pal.hex, rgb: pal.rgb, lab: pal.lab, row: rc[0], col: rc[1] });
    });
    return { tiles, cols, rows };
  }

  return { srgbToLab, labToSrgb, hexOf, kmeans, extractPalette, gridDims, buildTiles };
});
