/* Demo dataset: procedurally generates the 20 placeholder "memory" photos
   in the browser, so the deployed app needs no binary assets.
   Same story/hue arc as gen/make_placeholders.py. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DemoSet = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const CAPTIONS = [
    ['2019-06-14', 'The day we met'],
    ['2019-08-02', 'First date, that little cafe'],
    ['2019-09-21', 'Summer trip to the coast'],
    ['2020-02-11', 'First concert together'],
    ['2020-05-30', 'Lockdown baking experiments'],
    ['2020-07-19', 'The balcony plant that survived'],
    ['2021-04-10', 'Road trip, no plan'],
    ['2021-10-05', 'Moving into our first flat'],
    ['2022-03-18', 'First holiday abroad'],
    ['2022-06-25', 'Farmers market Sundays'],
    ['2022-09-09', 'Learning to cook together'],
    ['2023-07-15', 'Open-air cinema night'],
    ['2023-11-03', 'The little city we love'],
    ['2024-01-27', 'Friends over, total chaos'],
    ['2024-05-19', 'Hiking the ridge'],
    ['2024-08-08', 'Birthday surprise'],
    ['2024-12-12', 'The bookshop date'],
    ['2025-01-01', 'New year, same us'],
    ['2025-06-21', 'The proposal'],
    ['2025-11-30', 'Today'],
  ];

  const WAYPOINTS = [[0.0, 0.93], [0.2, 0.03], [0.45, 0.33], [0.7, 0.58], [1.0, 0.09]];

  function hueAt(t) {
    for (let i = 0; i < WAYPOINTS.length - 1; i++) {
      const [t0, h0] = WAYPOINTS[i];
      const [t1, h1] = WAYPOINTS[i + 1];
      if (t0 <= t && t <= t1) return h0 + (h1 - h0) * (t - t0) / (t1 - t0);
    }
    return WAYPOINTS[WAYPOINTS.length - 1][1];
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

  // The colours are given as hue, saturation, value (as in gen/make_placeholders.py), while CSS wants
  // hue, saturation, lightness. Passing the value on as lightness would wash everything out to white.
  function hsv(h, s, v) {
    const l = v * (1 - s / 2), sl = l > 0 && l < 1 ? (v - l) / Math.min(l, 1 - l) : 0;
    return `hsl(${(((h % 1) + 1) % 1) * 360},${(sl * 100).toFixed(1)}%,${(l * 100).toFixed(1)}%)`;
  }

  function drawPhoto(t, W, H) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext('2d');
    const h = hueAt(t);

    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, hsv(h, 0.55, 0.96));
    grad.addColorStop(1, hsv(h, 0.30, 0.74));
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);

    const sx = W * (0.2 + 0.6 * t);
    const sy = H * (0.28 + 0.18 * Math.sin(t * Math.PI));
    g.fillStyle = hsv(0.11, 0.55, 1);
    g.beginPath();
    g.arc(sx, sy, W * (0.06 + 0.012 * t), 0, Math.PI * 2);
    g.fill();

    const ridges = [[0.06, 0.68, 0.42, 0], [0.09, 0.78, 0.28, 2]];
    for (const [amp, base, v, phase] of ridges) {
      g.fillStyle = hsv(h - 0.04, 0.5, v);
      g.beginPath();
      g.moveTo(0, H);
      for (let x = 0; x <= W; x += 8) {
        const xn = x / W;
        const y = H * (base + amp * Math.sin(xn * (3 + phase) + t * 5 + phase) + 0.03 * Math.sin(xn * 11 + phase));
        g.lineTo(x, y);
      }
      g.lineTo(W, H);
      g.closePath();
      g.fill();
    }

    const img = g.getImageData(0, 0, W, H);
    const rng = mulberry32(Math.round(t * 1000) + 7);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rng() - 0.5) * 6;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    g.putImageData(img, 0, 0);

    const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);

    return canvas;
  }

  function canvasPixels(canvas, maxDim) {
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(canvas, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    const px = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
    return px;
  }

  // Pipeline: the pipeline.js API (passed in so this file stays load-order independent)
  function generate(Pipeline) {
    const W = 640, H = 480;
    const photos = [];
    for (let i = 0; i < CAPTIONS.length; i++) {
      const t = i / (CAPTIONS.length - 1);
      const canvas = drawPhoto(t, W, H);
      const [date, caption] = CAPTIONS[i], src = canvas.toDataURL('image/jpeg', 0.85);
      photos.push({
        id: String(i + 1).padStart(2, '0'), date, caption, w: W, h: H, full: src, thumb: src,
        palette: Pipeline.extractPalette(canvasPixels(canvas, 160)),
      });
    }
    return photos;
  }

  return { CAPTIONS, hueAt, generate };
});
