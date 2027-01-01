/* Memory Mosaic vision — finds the mosaic in the camera picture and follows it.
   No dependencies. Runs as window.Vision in the browser and module.exports in Node (tests).

   Grid units: one unit per tile, so tile (row r, col c) covers u in [c, c+1] and v in [r, r+1].
   H is a 3x3 homography (row-major) that takes grid (u, v) to picture pixels.

   detect: flat square patches -> neighbouring patches form a lattice -> work out which patch is
           which tile, from the shape of the grid and the pattern of colours.
   follow: from then on the lines between the tiles are tracked from picture to picture. That keeps
           working when the phone is so close that only a few tiles are in view. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Vision = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  /* ---------- small linear algebra ---------- */

  // Solves the n x n system A x = b (row-major A, both overwritten). Returns null if singular.
  function solve(A, b, n) {
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[p * n + c])) p = r;
      if (Math.abs(A[p * n + c]) < 1e-12) return null;
      if (p !== c) {
        for (let k = c; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t; }
        const t = b[c]; b[c] = b[p]; b[p] = t;
      }
      for (let r = c + 1; r < n; r++) {
        const f = A[r * n + c] / A[c * n + c];
        if (!f) continue;
        for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
        b[r] -= f * b[c];
      }
    }
    for (let r = n - 1; r >= 0; r--) {
      let s = b[r];
      for (let k = r + 1; k < n; k++) s -= A[r * n + k] * b[k];
      b[r] = s / A[r * n + r];
    }
    return b;
  }

  function mul(A, B) {
    const C = new Float64Array(9);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
      }
    }
    return C;
  }

  function invert(H) {
    const [a, b, c, d, e, f, g, h, i] = H;
    const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) return null;
    return Float64Array.of(
      A / det, (c * h - b * i) / det, (b * f - c * e) / det,
      B / det, (a * i - c * g) / det, (c * d - a * f) / det,
      C / det, (b * g - a * h) / det, (a * e - b * d) / det);
  }

  function at(H, u, v) {
    const w = H[6] * u + H[7] * v + H[8];
    return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
  }

  // Normal equations for the 8 unknowns of a homography; row is one linear equation.
  function addRow(A, b, row, rhs, w) {
    for (let i = 0; i < 8; i++) {
      if (!row[i]) continue;
      const wi = w * row[i];
      for (let j = 0; j < 8; j++) A[i * 8 + j] += wi * row[j];
      b[i] += wi * rhs;
    }
  }

  // Turns a solution in shifted/scaled coordinates back into a plain grid -> pixel homography.
  function compose(g, mu, mv, du, mx, my, dx) {
    const G = Float64Array.of(g[0], g[1], g[2], g[3], g[4], g[5], g[6], g[7], 1);
    const H = mul(mul([dx, 0, mx, 0, dx, my, 0, 0, 1], G), [1 / du, 0, -mu / du, 0, 1 / du, -mv / du, 0, 0, 1]);
    if (Math.abs(H[8]) < 1e-12) return null;
    for (let i = 0; i < 9; i++) H[i] /= H[8];
    H[8] = 1;
    return H;
  }

  // Least-squares homography through points {u, v, x, y}. `stiff` holds the perspective part small.
  function fitPoints(pts, stiff) {
    let mu = 0, mv = 0, mx = 0, my = 0;
    for (const p of pts) { mu += p.u; mv += p.v; mx += p.x; my += p.y; }
    const n = pts.length;
    mu /= n; mv /= n; mx /= n; my /= n;
    let du = 0, dx = 0;
    for (const p of pts) {
      du += (p.u - mu) ** 2 + (p.v - mv) ** 2;
      dx += (p.x - mx) ** 2 + (p.y - my) ** 2;
    }
    du = Math.sqrt(du / n) || 1; dx = Math.sqrt(dx / n) || 1;
    const A = new Float64Array(64), b = new Float64Array(8);
    for (const p of pts) {
      const U = (p.u - mu) / du, V = (p.v - mv) / du, X = (p.x - mx) / dx, Y = (p.y - my) / dx;
      addRow(A, b, [U, V, 1, 0, 0, 0, -U * X, -V * X], X, 1);
      addRow(A, b, [0, 0, 0, U, V, 1, -U * Y, -V * Y], Y, 1);
    }
    A[54] += stiff; A[63] += stiff;
    const g = solve(A, b, 8);
    return g && compose(g, mu, mv, du, mx, my, dx);
  }

  /* ---------- pictures ---------- */

  // Splits RGBA into three planes and smooths lightly (1-2-1) against noise and screen moire.
  function picture(rgba, w, h) {
    const n = w * h, planes = [];
    for (let c = 0; c < 3; c++) {
      const a = new Float32Array(n), t = new Float32Array(n);
      for (let i = 0, j = c; i < n; i++, j += 4) a[i] = rgba[j];
      for (let y = 0; y < h; y++) {
        const o = y * w;
        t[o] = a[o]; t[o + w - 1] = a[o + w - 1];
        for (let i = o + 1, e = o + w - 1; i < e; i++) t[i] = (a[i - 1] + 2 * a[i] + a[i + 1]) * 0.25;
      }
      for (let x = 0; x < w; x++) { a[x] = t[x]; a[n - w + x] = t[n - w + x]; }
      for (let i = w, e = n - w; i < e; i++) a[i] = (t[i - w] + 2 * t[i] + t[i + w]) * 0.25;
      planes.push(a);
    }
    return { w, h, planes };
  }

  function half(im) {
    const w = im.w >> 1, h = im.h >> 1;
    return {
      w, h,
      planes: im.planes.map((a) => {
        const o = new Float32Array(w * h);
        for (let y = 0, i = 0; y < h; y++) {
          for (let x = 0, j = y * 2 * im.w; x < w; x++, i++, j += 2) {
            o[i] = (a[j] + a[j + 1] + a[j + im.w] + a[j + im.w + 1]) * 0.25;
          }
        }
        return o;
      }),
    };
  }

  // How abruptly the colour changes at each pixel. Tiles are calm areas between high values.
  function edges(im, gain) {
    const { w, h, planes } = im;
    const B = new Float32Array(w * h).fill(255);
    const [r, g, b] = planes;
    for (let y = 1; y < h - 1; y++) {
      for (let i = y * w + 1, e = y * w + w - 1; i < e; i++) {
        let m = Math.abs(r[i + 1] - r[i - 1]), d;
        if ((d = Math.abs(g[i + 1] - g[i - 1])) > m) m = d;
        if ((d = Math.abs(b[i + 1] - b[i - 1])) > m) m = d;
        if ((d = Math.abs(r[i + w] - r[i - w])) > m) m = d;
        if ((d = Math.abs(g[i + w] - g[i - w])) > m) m = d;
        if ((d = Math.abs(b[i + w] - b[i - w])) > m) m = d;
        B[i] = m * gain;
      }
    }
    return B;
  }

  /* ---------- finding the grid ---------- */

  // Collects calm, roughly square patches. The shape test compares the area with the spread of the
  // pixels: for any parallelogram area = 12 * sqrt(det(covariance)), whatever its tilt.
  function patches(im, B, limit, level, out) {
    const { w, h } = im, [R, G, Bl] = im.planes;
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h);
    const k = 1 << level, off = (k - 1) / 2;
    for (let start = 0; start < seen.length; start++) {
      if (seen[start] || B[start] >= limit) continue;
      let sp = 0, n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, r = 0, g = 0, b = 0;
      let x0 = w, x1 = 0, y0 = h, y1 = 0;
      stack[sp++] = start; seen[start] = 1;
      while (sp) {
        const i = stack[--sp], y = (i / w) | 0, x = i - y * w;
        n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        r += R[i]; g += G[i]; b += Bl[i];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (!seen[i + 1] && B[i + 1] < limit) { seen[i + 1] = 1; stack[sp++] = i + 1; }
        if (!seen[i - 1] && B[i - 1] < limit) { seen[i - 1] = 1; stack[sp++] = i - 1; }
        if (!seen[i + w] && B[i + w] < limit) { seen[i + w] = 1; stack[sp++] = i + w; }
        if (!seen[i - w] && B[i - w] < limit) { seen[i - w] = 1; stack[sp++] = i - w; }
      }
      if (n < 40) continue;
      if (x0 <= 1 || y0 <= 1 || x1 >= w - 2 || y1 >= h - 2) continue; // cut off by the picture border
      const mx = sx / n, my = sy / n;
      const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my;
      const shape = n / (12 * Math.sqrt(Math.max(1e-6, cxx * cyy - cxy * cxy)));
      if (shape < 0.8 || shape > 1.16) continue;
      const root = Math.sqrt((cxx - cyy) ** 2 + 4 * cxy * cxy);
      if ((cxx + cyy + root) > 2.8 * (cxx + cyy - root)) continue; // too long and thin
      if (n < 0.52 * (x1 - x0 + 1) * (y1 - y0 + 1)) continue;
      out.push({ x: mx * k + off, y: my * k + off, s: Math.sqrt(n) * k, rgb: [r / n, g / n, b / n] });
    }
  }

  // The same tile shows up at several thresholds and sizes; keep the largest version of each.
  function distinct(list) {
    list.sort((a, b) => b.s - a.s);
    const keep = [];
    for (const p of list) {
      if (!keep.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.4 * q.s && p.s > 0.45 * q.s)) keep.push(p);
    }
    return keep.slice(0, 260);
  }

  // Links patches to their neighbours and grows groups that sit on one common lattice.
  function lattices(ps) {
    const n = ps.length, DIR = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const link = DIR.map(() => new Int16Array(n).fill(-1));
    for (let a = 0; a < n; a++) {
      const cost = [1e9, 1e9, 1e9, 1e9], p = ps[a];
      for (let b = 0; b < n; b++) {
        if (a === b) continue;
        const q = ps[b], ratio = q.s / p.s;
        if (ratio < 0.62 || ratio > 1.6) continue;
        const s = (p.s + q.s) / 2, dx = q.x - p.x, dy = q.y - p.y;
        const ax = Math.abs(dx), ay = Math.abs(dy), far = Math.max(ax, ay);
        if (far < 0.85 * s || far > 1.8 * s || Math.min(ax, ay) > 0.42 * far) continue;
        const k = ax > ay ? (dx > 0 ? 0 : 2) : (dy > 0 ? 1 : 3);
        if (ax + ay < cost[k]) { cost[k] = ax + ay; link[k][a] = b; }
      }
    }
    const group = new Int16Array(n).fill(-1), found = [];
    for (let s = 0; s < n; s++) {
      if (group[s] >= 0) continue;
      group[s] = found.length;
      const nodes = [{ i: 0, j: 0, p: ps[s] }], queue = [[s, 0, 0]];
      while (queue.length) {
        const [a, i, j] = queue.pop();
        for (let k = 0; k < 4; k++) {
          const b = link[k][a];
          if (b < 0 || group[b] >= 0 || link[(k + 2) % 4][b] !== a) continue;
          group[b] = found.length;
          const ni = i + DIR[k][0], nj = j + DIR[k][1];
          nodes.push({ i: ni, j: nj, p: ps[b] });
          queue.push([b, ni, nj]);
        }
      }
      found.push(nodes);
    }
    return found.filter((g) => g.length >= 4).sort((a, b) => b.length - a.length).slice(0, 4)
      .map((g) => settle(g, ps)).filter(Boolean);
  }

  const spread = (nodes, key) => {
    let lo = Infinity, hi = -Infinity;
    for (const n of nodes) { if (n[key] < lo) lo = n[key]; if (n[key] > hi) hi = n[key]; }
    return [lo, hi];
  };

  // Fits the lattice, drops patches that do not sit on it, and picks up ones that were not linked.
  function settle(nodes, ps) {
    const fit = (ns) => fitPoints(ns.map((n) => ({ u: n.i + 0.5, v: n.j + 0.5, x: n.p.x, y: n.p.y })), ns.length < 9 ? 3 : 0.3);
    let H = null;
    for (let round = 0; round < 4; round++) {
      const [i0, i1] = spread(nodes, 'i'), [j0, j1] = spread(nodes, 'j');
      if (nodes.length < 4 || i1 === i0 || j1 === j0) return null;
      H = fit(nodes);
      const back = H && invert(H);
      if (!back) return null;
      const cells = new Map();
      for (const p of ps) {
        const [u, v] = at(back, p.x, p.y), i = Math.floor(u), j = Math.floor(v);
        if (i < i0 - 2 || i > i1 + 2 || j < j0 - 2 || j > j1 + 2) continue;
        const miss = Math.hypot(u - i - 0.5, v - j - 0.5);
        if (miss > 0.2) continue;
        const a = at(H, i, j + 0.5), b = at(H, i + 1, j + 0.5);
        const size = p.s / Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (size < 0.5 || size > 1.25) continue;
        const key = i + ',' + j, old = cells.get(key);
        if (!old || miss < old.miss) cells.set(key, { i, j, p, miss });
      }
      nodes = [...cells.values()];
    }
    return { nodes, H };
  }

  // How well the seen colours follow the wanted pattern (-1..1), ignoring overall brightness, contrast
  // and colour cast. Overexposed values say nothing about the colour and are left out. Returns null
  // when there is too little left, or too little variety in the mosaic, to judge.
  function likeness(want, got) {
    let ab = 0, aa = 0, bb = 0, used = 0;
    for (let c = 0; c < 3; c++) {
      let ma = 0, mb = 0, n = 0;
      for (let i = 0; i < want.length; i++) if (got[i][c] < 247) { ma += want[i][c]; mb += got[i][c]; n++; }
      if (n < 3) continue;
      ma /= n; mb /= n; used += n;
      for (let i = 0; i < want.length; i++) {
        if (got[i][c] >= 247) continue;
        const x = want[i][c] - ma, y = got[i][c] - mb;
        ab += x * y; aa += x * x; bb += y * y;
      }
    }
    if (used < 1.2 * want.length || Math.sqrt(aa / used) < 7) return null;
    return ab / Math.sqrt(aa * bb + 1e-6);
  }

  /* ---------- the finder ---------- */

  const SHIFTS = [];
  for (let r = -1; r <= 1; r++) for (let c = -1; c <= 1; c++) SHIFTS.push([r, c]);

  class Finder {
    // Each grid: { cols, rows, colors } with colors[row * cols + col] = [r, g, b], or null where no tile
    // is. Several grids are other mosaics, or other layouts of the same tiles; `grid` is the one that was
    // recognised.
    constructor(...grids) {
      this.grids = grids.map((g) => Object.assign(g, { count: g.colors.filter(Boolean).length }));
      this.grid = grids[0];
      this.reset();
    }

    reset() {
      this.H = null;        // raw position, used for tracking
      this.view = null;     // smoothed position, used for drawing
      this.locked = false;
      this.trust = 0;
      this.misses = 0;
      this.frame = 0;
      this.other = 0;       // how long a grid has been seen that is not this mosaic
      this.seen = null;     // tile colours as this camera sees them
      this.small = null;
      this.speed = [0, 0];  // movement between the last two pictures, in pixels
      this.usual = 0;       // how well the colours have been matching lately (0 = perfectly)
      this.slip = new Float64Array(SHIFTS.length);
    }

    tile(r, c) {
      return r >= 0 && c >= 0 && r < this.grid.rows && c < this.grid.cols ? this.grid.colors[r * this.grid.cols + c] : null;
    }

    level(l) {
      while (this.pics.length <= l) this.pics.push(half(this.pics[this.pics.length - 1]));
      return this.pics[l];
    }

    // The picture was magnified by k around its centre (pinch zoom): move the known position along.
    zoomBy(k) {
      if (!this.size) return;
      const cx = this.size[0] / 2, cy = this.size[1] / 2;
      const Z = [k, 0, cx * (1 - k), 0, k, cy * (1 - k), 0, 0, 1];
      if (this.H) this.H = mul(Z, this.H);
      if (this.view) this.view = mul(Z, this.view);
      this.small = null;
    }

    // Looks at one camera picture (RGBA bytes). Returns true while the mosaic is known.
    look(rgba, w, h) {
      this.frame++;
      this.size = [w, h];
      this.pics = [picture(rgba, w, h)];
      const small = this.level(3);
      if (this.H) {
        const next = this.track(small);
        if (next) {
          const c = at(invert(this.H), w / 2, h / 2), p = at(next, c[0], c[1]);
          this.speed = [p[0] - w / 2, p[1] - h / 2];
          this.H = next; this.misses = 0; this.trust++;
          if (this.trust >= 3) this.locked = true;
        } else if (++this.misses > (this.locked ? 6 : 1)) {
          this.lose();
        } else {
          this.H = mul([1, 0, this.speed[0], 0, 1, this.speed[1], 0, 0, 1], this.H);
        }
      }
      // Without a position: search. With one: check it now and then.
      if (!this.H || this.frame % 10 === 0) this.search();
      this.small = small;
      this.smooth();
      return this.locked;
    }

    lose() {
      this.H = this.view = null;
      this.locked = false;
      this.trust = this.misses = 0;
      this.speed = [0, 0];
      this.slip.fill(0);
    }

    /* ----- search ----- */

    search() {
      const found = this.detect();
      if (!found) return;
      if (found.H) {
        this.other = 0;
        if (this.H) {
          const c = at(this.H, this.grid.cols / 2, this.grid.rows / 2), d = at(found.H, this.grid.cols / 2, this.grid.rows / 2);
          if (found.grid === this.grid && Math.hypot(c[0] - d[0], c[1] - d[1]) < 0.4 * this.pitch(found.H)) return; // already right
          if (this.fit(found.lat) > found.rho - 0.1) return; // the colours do not speak against the position we have
          this.view = null;
        }
        this.grid = found.grid;
        this.H = this.follow(found.H) || found.H;
        this.slip.fill(0);
        this.learn(this.H, 1);
      } else if (found.wrong && this.H && this.zoom() < 1.15) { // up close it could be a keyboard next to it
        this.lose(); // locked on by shape alone, and now the colours say it is another mosaic
      } else if (!this.H && found.stranger) {
        this.other++;
      }
    }

    detect() {
      const top = this.level(0);
      // brighten dark scenes so the thresholds keep their meaning
      const g = top.planes[1], sample = [];
      for (let i = 0; i < g.length; i += 97) sample.push(g[i]);
      sample.sort((a, b) => a - b);
      const gain = Math.min(2.5, Math.max(1, 200 / (sample[(sample.length * 0.95) | 0] + 1)));
      const list = [];
      for (let l = 0; l < 3; l++) {
        const im = this.level(l), B = edges(im, gain);
        for (const limit of [9, 16, 28]) patches(im, B, limit, l, list);
      }
      const ps = distinct(list);
      let best = null, stranger = false, wrong = false;
      for (const lat of lattices(ps)) {
        let known = false;
        for (const grid of this.grids) {
          const id = this.identify(lat, grid);
          if (id.ok) known = true;
          if (id.ok && (!best || id.score > best.score)) best = id;
          if (id.wrong && grid === this.grid) wrong = true;
        }
        const [i0, i1] = spread(lat.nodes, 'i'), [j0, j1] = spread(lat.nodes, 'j');
        if (!known && lat.nodes.length >= 9 && i1 - i0 >= 2 && j1 - j0 >= 2) stranger = true;
      }
      this.debug = { patches: ps, best };
      if (best) {
        const { nodes } = best.lat;
        const H = fitPoints(nodes.map((n) => ({ u: n.i + best.c0 + 0.5, v: n.j + best.r0 + 0.5, x: n.p.x, y: n.p.y })), nodes.length < 9 ? 3 : 0.3);
        if (H) return { H, grid: best.grid, lat: best.lat, rho: best.rho };
      }
      return { H: null, stranger, wrong };
    }

    // How well patches match the tiles at the present position: 1 = same colours, 0 or less = nothing alike.
    fit(lat) {
      const back = invert(this.H), want = [], got = [];
      for (const { p } of lat.nodes) {
        const [u, v] = at(back, p.x, p.y), t = this.tile(Math.floor(v), Math.floor(u));
        if (t) { want.push(t); got.push(p.rgb); }
      }
      if (want.length < 4 || want.length < 0.6 * lat.nodes.length) return 0;
      const like = likeness(want, got);
      return like === null ? 1 : like;
    }

    // Tries every way to lay the lattice over a known mosaic and scores the fit.
    identify(lat, grid) {
      const { cols, rows, colors, count } = grid, [w, h] = this.size;
      const [i0, i1] = spread(lat.nodes, 'i'), [j0, j1] = spread(lat.nodes, 'j');
      const has = new Set(lat.nodes.map((n) => n.i + ',' + n.j));
      const pitch = this.pitch(lat.H, (i0 + i1 + 1) / 2, (j0 + j1 + 1) / 2);
      const tries = [];
      for (let c0 = -i1; c0 <= cols - 1 - i0; c0++) {
        for (let r0 = -j1; r0 <= rows - 1 - j0; r0++) {
          const want = [], got = [];
          let outside = 0, missing = 0;
          for (const n of lat.nodes) {
            const r = n.j + r0, c = n.i + c0, off = r < 0 || c < 0 || r >= rows || c >= cols, t = !off && colors[r * cols + c];
            if (t) { want.push(t); got.push(n.p.rgb); } else if (off) outside++;
          }
          if (want.length < 4 || outside > want.length) continue;
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              if (!colors[r * cols + c] || has.has((c - c0) + ',' + (r - r0))) continue;
              const [x, y] = at(lat.H, c - c0 + 0.5, r - r0 + 0.5), m = 0.62 * pitch;
              if (x > m && y > m && x < w - m && y < h - m) missing++;
            }
          }
          const like = likeness(want, got), rho = like === null ? 0.5 : like;
          tries.push({ c0, r0, lat, grid, inside: want.length, outside, missing, rho, blind: like === null, score: want.length * (0.5 + 0.5 * rho) - outside - 0.35 * missing });
        }
      }
      if (!tries.length) return { ok: false, score: -1 };
      tries.sort((a, b) => b.score - a.score);
      const best = tries[0], margin = tries[1] ? best.score - tries[1].score : best.score;
      const { inside, outside, missing, rho, blind } = best;
      // Measured on simulated pictures: the right mosaic scores above 0.7, a wrong one below 0.35.
      const whole = !blind && rho >= 0.5 && inside >= 0.6 * count && outside <= 0.35 * inside;
      const part = !blind && rho >= 0.8 && inside >= 6 && outside <= 0.2 * inside && margin > 0.1 * inside;
      // colours unreadable (too bright): only a complete grid of exactly the right size will do
      const shape = (blind || rho >= 0.4) && inside >= 0.9 * count && outside === 0 && missing <= 1;
      best.ok = (whole || part || shape) && missing <= 0.45 * inside && margin > 0.4;
      best.wrong = !best.ok && !blind && rho < 0.35 && inside >= 0.6 * count;
      return best;
    }

    /* ----- follow ----- */

    // New position, starting from two guesses: the hand keeps moving as it did, or it moved the way
    // the thumbnails suggest. The colours of the tiles tell which one is right.
    track(small) {
      let best = null;
      for (const guess of [() => this.speed, () => this.motion(small)]) {
        const [dx, dy] = guess();
        const H = this.follow(mul([1, 0, dx, 0, 1, dy, 0, 0, 1], this.H));
        const now = H && this.compare(H);
        if (now && (!best || now.cost < best.cost - 0.1)) best = now;
        if (best && best.cost < 0.8) break;
      }
      if (!best) return null;
      this.checkSlip(best);
      return best.H;
    }

    // Overall movement since the last picture, from tiny brightness thumbnails. A mosaic looks much the
    // same when it moves by a whole tile, so steady movement is preferred over sudden jumps.
    motion(now) {
      const old = this.small;
      if (!old || old.w !== now.w || old.h !== now.h) return [0, 0];
      const { w, h } = now, a = old.planes[1], b = now.planes[1];
      let ma = 0, mb = 0;
      for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
      const shift = (mb - ma) / a.length, M = 6, ex = this.speed[0] / 8, ey = this.speed[1] / 8;
      const cost = (dx, dy) => {
        let s = 0, n = 0;
        for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y++) {
          const o = y * w, p = (y - dy) * w;
          for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x++) { s += Math.abs(b[o + x] - a[p + x - dx] - shift); n++; }
        }
        return s / n + 0.6 * Math.hypot(dx - ex, dy - ey);
      };
      let best = Infinity, bx = 0, by = 0;
      for (let dy = -M; dy <= M; dy++) for (let dx = -M; dx <= M; dx++) { const c = cost(dx, dy); if (c < best) { best = c; bx = dx; by = dy; } }
      const fine = (lo, mid, hi) => (lo + hi - 2 * mid > 1e-6 ? Math.max(-0.5, Math.min(0.5, (lo - hi) / (2 * (lo + hi - 2 * mid)))) : 0);
      const fx = Math.abs(bx) < M ? fine(cost(bx - 1, by), best, cost(bx + 1, by)) : 0;
      const fy = Math.abs(by) < M ? fine(cost(bx, by - 1), best, cost(bx, by + 1)) : 0;
      return [(bx + fx) * 8, (by + fy) * 8];
    }

    // Side length of a tile in pixels, at a grid position (default: whatever is in the picture centre).
    pitch(H, u, v) {
      if (u === undefined) {
        const back = invert(H);
        [u, v] = back ? at(back, this.size[0] / 2, this.size[1] / 2) : [0, 0];
        u = Math.max(0, Math.min(this.grid.cols, u)); v = Math.max(0, Math.min(this.grid.rows, v));
      }
      const l = at(H, u - 0.5, v), r = at(H, u + 0.5, v), t = at(H, u, v - 0.5), b = at(H, u, v + 0.5);
      return Math.sqrt(Math.hypot(r[0] - l[0], r[1] - l[1]) * Math.hypot(b[0] - t[0], b[1] - t[1]));
    }

    // 1 = the whole mosaic just fits the picture; 2 = twice as close.
    zoom(H) {
      return this.pitch(H || this.H) / Math.min(this.size[0] / this.grid.cols, this.size[1] / this.grid.rows);
    }

    // Snaps a predicted position to the lines between the tiles. Returns null if they are not there.
    follow(H0) {
      let H = H0, lines = null;
      for (const reach of [0.4, 0.22, 0.12]) {
        lines = this.lines(H, reach);
        if (lines.length < 5) return null;
        H = this.snap(lines, H);
        if (!H) return null;
      }
      let hits = 0, all = 0;
      for (const m of lines) {
        const [x, y] = at(H, m.u, m.v);
        const miss = Math.abs((m.x - x) * m.nx + (m.y - y) * m.ny) / m.s;
        all += 1;
        if (m.w > 0.3 && miss < 0.07) hits += 1;
      }
      this.quality = hits / all;
      const p = this.pitch(H), q = this.pitch(H0);
      if (!(p > 6) || p / q > 1.5 || q / p > 1.5) return null;
      return this.quality >= 0.42 ? H : null;
    }

    // Measures where the line between two tiles really is, for every line in view.
    lines(H, reach) {
      const { cols, rows } = this.grid, out = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c <= cols; c++) {
          const a = this.tile(r, c - 1), b = this.tile(r, c);
          if (!a && !b) continue;
          for (const t of [0.3, 0.7]) this.probe(H, c, r + t, 0, 1, a && b ? 1 : 0.5, reach, out);
        }
      }
      for (let r = 0; r <= rows; r++) {
        for (let c = 0; c < cols; c++) {
          const a = this.tile(r - 1, c), b = this.tile(r, c);
          if (!a && !b) continue;
          for (const t of [0.3, 0.7]) this.probe(H, c + t, r, 1, 0, a && b ? 1 : 0.5, reach, out);
        }
      }
      return out;
    }

    // Reads the colours across one line and finds the sharpest change near its expected place.
    probe(H, u, v, du, dv, weight, reach, out) {
      const [w, h] = this.size, [x, y] = at(H, u, v);
      if (!(x > 2 && y > 2 && x < w - 3 && y < h - 3)) return;
      const a = at(H, u + du * 0.18, v + dv * 0.18), b = at(H, u - du * 0.18, v - dv * 0.18);
      let tx = a[0] - b[0], ty = a[1] - b[1];
      const len = Math.hypot(tx, ty);
      if (!(len > 1)) return;
      const nx = -ty / len, ny = tx / len;
      const c = at(H, u + dv * 0.5, v + du * 0.5), d = at(H, u - dv * 0.5, v - du * 0.5);
      const s = Math.abs((c[0] - d[0]) * nx + (c[1] - d[1]) * ny);
      if (!(s > 5)) return;
      const l = s < 48 ? 0 : s < 96 ? 1 : s < 192 ? 2 : 3;
      const im = this.level(l), k = 1 / (1 << l), off = ((1 << l) - 1) / 2;
      const [R, G, B] = im.planes, W = im.w, Hh = im.h;
      const step = Math.max(1, Math.round(0.045 * s * k)), box = step;
      const K = Math.max(2, Math.ceil(reach * s * k)), M = K + box + step, N = 2 * M + 1;
      const cx = (x - off) * k, cy = (y - off) * k;
      const pr = Finder.buf[0], pg = Finder.buf[1], pb = Finder.buf[2], e = Finder.buf[3];
      if (N > pr.length) return;
      for (let i = 0; i < N; i++) {
        let r = 0, g = 0, bl = 0;
        for (let q = -1.5; q <= 1.5; q++) {
          let px = Math.round(cx + nx * (i - M) + tx * k * q * 0.3), py = Math.round(cy + ny * (i - M) + ty * k * q * 0.3);
          px = px < 0 ? 0 : px >= W ? W - 1 : px; py = py < 0 ? 0 : py >= Hh ? Hh - 1 : py;
          const j = py * W + px;
          r += R[j]; g += G[j]; bl += B[j];
        }
        pr[i] = r * 0.25; pg[i] = g * 0.25; pb[i] = bl * 0.25;
      }
      for (let i = 0; i < N; i++) {
        if (i < step || i >= N - step) { e[i] = 0; continue; }
        e[i] = Math.max(Math.abs(pr[i + step] - pr[i - step]), Math.abs(pg[i + step] - pg[i - step]), Math.abs(pb[i + step] - pb[i - step]));
      }
      let best = -1, bi = M, sum = 0;
      for (let i = M - K; i <= M + K; i++) {
        let t = 0;
        for (let q = -box; q <= box; q++) t += e[i + q];
        t /= 2 * box + 1;
        sum += t;
        const near = t * (1 - 0.35 * ((i - M) / K) ** 2);
        if (near > best) { best = near; bi = i; }
      }
      const mean = sum / (2 * K + 1), clear = (best - mean) / (best + 5);
      let num = 0, den = 0;
      for (let i = Math.max(step, bi - 2 * box); i <= Math.min(N - step - 1, bi + 2 * box); i++) {
        const q = Math.max(0, e[i] - mean * 0.5);
        num += i * q; den += q;
      }
      const o = ((den ? num / den : bi) - M) / k;
      out.push({ u, v, x: x + nx * o, y: y + ny * o, nx, ny, s, w: Math.max(0, Math.min(1, clear * 2)) * weight * Math.min(1, best / 8) });
    }

    // Best homography through the measured lines. Leans on the previous one where lines are scarce.
    snap(lines, H0) {
      const back = invert(H0);
      if (!back) return null;
      const [w, h] = this.size;
      let [uc, vc] = at(back, w / 2, h / 2);
      uc = Math.max(0, Math.min(this.grid.cols, uc)); vc = Math.max(0, Math.min(this.grid.rows, vc));
      const [xc, yc] = at(H0, uc, vc), s = this.pitch(H0, uc, vc);
      // the predicted homography in the same local coordinates
      const P = mul(mul([1 / s, 0, -xc / s, 0, 1 / s, -yc / s, 0, 0, 1], H0), [1, 0, uc, 0, 1, vc, 0, 0, 1]);
      for (let i = 0; i < 9; i++) P[i] /= P[8] || 1;
      let H = H0;
      for (let round = 0; round < 3; round++) {
        const A = new Float64Array(64), b = new Float64Array(8);
        for (const m of lines) {
          if (m.w <= 0) continue;
          const U = m.u - uc, V = m.v - vc, X = (m.x - xc) / s, Y = (m.y - yc) / s;
          const [px, py] = at(H, m.u, m.v);
          const miss = Math.abs((m.x - px) * m.nx + (m.y - py) * m.ny) / m.s;
          const weight = round ? m.w / (1 + (miss / 0.05) ** 2) : m.w;
          const depth = P[6] * U + P[7] * V + 1, z = m.nx * X + m.ny * Y;
          addRow(A, b, [m.nx * U, m.nx * V, m.nx, m.ny * U, m.ny * V, m.ny, -z * U, -z * V], z, weight / (depth * depth));
        }
        for (const [U, V] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const [X, Y] = at(P, U, V);
          addRow(A, b, [U, V, 1, 0, 0, 0, -U * X, -V * X], X, 0.06);
          addRow(A, b, [0, 0, 0, U, V, 1, -U * Y, -V * Y], Y, 0.06);
        }
        A[54] += 4; b[6] += 4 * P[6];
        A[63] += 4; b[7] += 4 * P[7];
        const g = solve(A, b, 8);
        H = g && compose(g, uc, vc, 1, xc, yc, s);
        if (!H) return null;
      }
      return H;
    }

    /* ----- telling tiles apart by colour ----- */

    // Average colour in the middle of a cell, or null if it is not in view.
    colour(H, r, c) {
      const [w, h] = this.size, s = this.pitch(H, c + 0.5, r + 0.5);
      const l = s < 40 ? 0 : s < 80 ? 1 : s < 160 ? 2 : 3, im = this.level(l), k = 1 / (1 << l), off = ((1 << l) - 1) / 2;
      const sum = [0, 0, 0];
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          const [x, y] = at(H, c + 0.5 + a * 0.2, r + 0.5 + b * 0.2);
          if (!(x >= 0 && y >= 0 && x < w - 1 && y < h - 1)) return null;
          const j = Math.min(im.h - 1, Math.max(0, Math.round((y - off) * k))) * im.w + Math.min(im.w - 1, Math.max(0, Math.round((x - off) * k)));
          for (let q = 0; q < 3; q++) sum[q] += im.planes[q][j];
        }
      }
      return sum.map((q) => q / 9);
    }

    // Remembers how each tile (and the surroundings) looks through this camera, in this light.
    learn(H, rate, factor = 1) {
      const { cols, rows } = this.grid;
      if (!this.seen || rate === 1) { this.seen = new Map(); this.usual = 0; }
      for (let r = -1; r <= rows; r++) {
        for (let c = -1; c <= cols; c++) {
          const now = this.colour(H, r, c);
          if (!now) continue;
          const key = r + ',' + c, old = this.seen.get(key);
          this.seen.set(key, old ? old.map((q, i) => q + rate * (factor * now[i] - q)) : now.map((q) => q * factor));
        }
      }
    }

    // Compares the tiles in view with how they looked before, in place and one tile off in every
    // direction. cost: 0 = same colours, 6 = nothing alike.
    compare(H) {
      const { cols, rows } = this.grid, back = invert(H), [w, h] = this.size;
      const [uc, vc] = at(back, w / 2, h / 2), cells = [];
      for (let r = Math.max(-1, Math.floor(vc) - 3); r <= Math.min(rows, Math.floor(vc) + 3); r++) {
        for (let c = Math.max(-1, Math.floor(uc) - 3); c <= Math.min(cols, Math.floor(uc) + 3); c++) {
          const now = this.colour(H, r, c);
          if (now) cells.push([r, c, now]);
        }
      }
      let factor = 1;
      const costs = SHIFTS.map(([dr, dc]) => {
        const pairs = [];
        for (const [r, c, now] of cells) {
          const ref = this.seen && this.seen.get((r + dr) + ',' + (c + dc));
          if (ref) pairs.push([now, ref]);
        }
        if (pairs.length < 2 || pairs.length < 0.5 * cells.length) return null;
        let up = 0, down = 0; // one common brightness factor: the camera adapts its exposure
        for (const [now, ref] of pairs) for (let q = 0; q < 3; q++) { up += now[q] * ref[q]; down += now[q] * now[q]; }
        const f = Math.max(0.6, Math.min(1.7, up / (down + 1e-6)));
        let cost = 0;
        for (const [now, ref] of pairs) {
          let d = 0;
          for (let q = 0; q < 3; q++) d += (f * now[q] - ref[q]) ** 2;
          cost += Math.min(6, d / (3 * 2 * 11 * 11));
        }
        if (!dr && !dc) factor = f;
        return cost / pairs.length;
      });
      return { H, costs, factor, cost: costs[4] === null ? 0.5 : costs[4], proof: Math.min(8, cells.length) };
    }

    // After a jerk the grid can snap on one tile off. The colours give that away: from one picture to
    // the next they stop matching, while they do match one tile further. Slow changes are something
    // else (blur up close, the camera adapting to the light) and are simply learned.
    checkSlip(now) {
      const { costs, proof } = now, here = costs[4];
      if (here === null) return;
      const sudden = here > this.usual + 0.7 || this.misses > 0 || !this.locked;
      let worst = 0;
      for (let i = 0; i < SHIFTS.length; i++) {
        // glare can spoil all colours at once: only a place that fits much better counts
        const gain = i === 4 || costs[i] === null || costs[i] > 0.6 * here ? -1 : (here - costs[i]) * proof;
        this.slip[i] = Math.max(-2, 0.85 * this.slip[i] + (sudden ? Math.min(3, gain) : Math.min(0, gain)));
        if (sudden && gain > 6 && costs[i] < 0.4 * here) this.slip[i] = 5 + gain; // beyond doubt
        if (this.slip[i] > this.slip[worst]) worst = i;
      }
      if (this.slip[worst] > 5) {
        const [dr, dc] = SHIFTS[worst];
        now.H = mul(now.H, [1, 0, -dc, 0, 1, -dr, 0, 0, 1]);
        now.cost = costs[worst];
        this.slip.fill(0);
      } else if (!sudden) {
        this.usual += 0.2 * (here - this.usual);
        if (this.quality > 0.6) this.learn(now.H, 0.12, now.factor);
      }
    }

    /* ----- results ----- */

    // Calms the position for drawing: firm when the phone is still, quick when it moves.
    smooth() {
      if (!this.H) { this.view = null; return; }
      if (!this.view) { this.view = this.H; return; }
      const [w, h] = this.size, back = invert(this.H);
      if (!back) return;
      const [u, v] = at(back, w / 2, h / 2), s = this.pitch(this.H), pts = [];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = at(this.H, u + a, v + b), q = at(this.view, u + a, v + b);
        const move = Math.hypot(p[0] - q[0], p[1] - q[1]) / Math.max(s, 8);
        const f = Math.min(1, 0.3 + 9 * move);
        pts.push({ u: u + a, v: v + b, x: q[0] + f * (p[0] - q[0]), y: q[1] + f * (p[1] - q[1]) });
      }
      this.view = fitPoints(pts, 0) || this.H;
    }

    // Picture position of a grid point (smoothed).
    point(u, v) { return at(this.view || this.H, u, v); }

    // Which tile is at this picture position? Also tells how far inside the tile the point is.
    tileAt(x, y) {
      const back = this.view && invert(this.view);
      if (!back) return null;
      const [u, v] = at(back, x, y), c = Math.floor(u), r = Math.floor(v);
      if (!this.tile(r, c)) return null;
      return { row: r, col: c, u, v, depth: Math.min(u - c, c + 1 - u, v - r, r + 1 - v) };
    }
  }
  Finder.buf = [0, 1, 2, 3].map(() => new Float32Array(400));

  return { Finder, at, invert, fitPoints };
});
