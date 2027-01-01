/* The tiles of the main screen. On the start screen they float, for the mosaic they fly together.
   They are always the same elements, so the eye can follow every single tile. */
'use strict';
/* global DemoSet */

const Wall = (() => {
  const $ = (id) => document.getElementById(id);
  const home = $('home'), root = $('mosaic');
  const MOST = 240;  // largest tile, in px
  const FEW = 9;     // at least this many tiles float; hollow ones fill up if there are fewer photos
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  let floating = true, cols = 1, rows = 1;

  /* ---------- floating ---------- */

  function random(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 40 places to float in a field of w x h px, the largest first. The same field always gives the same
  // places, and the first ones do not depend on how many are used.
  let known = { key: '', list: [] };
  function places(w, h) {
    const key = `${Math.round(w)} x ${Math.round(h)}`;
    if (known.key === key) return known.list;
    const next = random(11), size = (i) => 0.22 + 0.78 * Math.exp(-((i / 7) ** 1.2)), list = [];
    let sum = 0;
    for (let i = 0; i < 24; i++) sum += size(i) ** 2;
    const unit = Math.min(Math.sqrt(0.31 * w * h / sum), 0.4 * Math.min(w, h)); // 24 tiles cover 31 % of the field
    for (let i = 0; i < 40; i++) {
      const s = unit * size(i), turn = (4 + 16 * next()) * (next() < 0.5 ? -1 : 1);
      let x = 0, y = 0, apart = 1.15; // distance to the others; what does not fit may come closer
      do {
        x = 0.4 * s + next() * (w - 0.8 * s);
        y = 0.6 * s + next() * (h - 1.2 * s);
        apart *= 0.994;
      } while (list.some((p) => Math.hypot(p.x - x, p.y - y) < apart * (p.s + s)));
      list.push({ x, y, s, turn, pale: size(i) > 0.54 ? 1 : size(i) > 0.34 ? 0.88 : 0.66 });
    }
    known = { key, list };
    return list;
  }

  // Gives every tile a place to float. The ones that stand out from the dark red wall get the large
  // places; a little chance keeps it from looking sorted. keep: tiles that have a place stay there.
  function scatter(keep) {
    const all = [...root.children], next = random(5);
    const weight = new Map(all.map((el) => {
      if (!el.tile) return [el, -1];
      const [l, a, b] = el.tile.lab;
      return [el, Math.hypot(0.6 * (l - 6), a - 12, b - 7) * (0.85 + 0.3 * next())];
    }));
    const taken = new Set(keep ? all.map((el) => el.spot) : []);
    let spot = 0;
    for (const el of [...all].sort((p, q) => weight.get(q) - weight.get(p))) {
      if (keep && el.spot >= 0) continue;
      while (taken.has(spot)) spot++;
      el.spot = spot++;
    }
  }

  /* ---------- the tiles ---------- */

  function make() {
    const el = document.createElement('button');
    el.type = 'button';
    el.spot = -1;
    el.style.setProperty('--pace', (16 + 14 * Math.random()).toFixed(1) + 's');
    el.style.setProperty('--when', (9 * Math.random()).toFixed(1) + 's');
    el.append(document.createElement('i'));
    el.firstChild.append(document.createElement('b')); // for its photo
    return el;
  }

  // Turns an element into a tile, or into a hollow one without tile. cell -1: only for the start screen.
  function dress(el, tile, cell, fresh) {
    const was = el.tile ? el.tile.id : '', photo = el.firstChild.firstChild;
    if (!tile || tile.id !== was) { photo.getAnimations().forEach((a) => a.cancel()); photo.style.backgroundImage = ''; }
    el.tile = tile || null;
    el.cell = cell;
    el.className = 'tile' + (tile ? '' : ' ghost') + (cell < 0 ? ' extra' : '') + (fresh || (tile && tile.id === was && el.classList.contains('fresh')) ? ' fresh' : '');
    el.disabled = !tile;
    // a hollow tile in a new mosaic lights up now and then, in one of the colours of the example
    el.style.setProperty('--colour', tile ? tile.hex : DemoSet.photos[(cell + 24) % 24].palette.kmeans.hex);
    if (!tile) { el.removeAttribute('aria-label'); return el; }
    el.setAttribute('aria-label', tile.caption || (tile.date ? 'Photo from ' + tile.date.slice(0, 10) : `Photo ${tile.nr}`));
    return el;
  }

  // tiles: made by Pipeline.buildTiles; count: number of tiles there will be in the end, the missing
  // ones are hollow; fresh: id of the tile that is getting its colour.
  function show(tiles, columns, lines, count, fresh = '') {
    cols = columns; rows = lines;
    const before = [...root.children], owner = new Map(before.filter((el) => el.tile).map((el) => [el.tile.id, el]));
    const place = new Map(tiles.map((t) => [t.row * cols + t.col, t])), stay = new Set(tiles.map((t) => owner.get(t.id)));
    const spare = before.filter((el) => !stay.has(el)), list = []; // hollow, or their photo is gone: used again
    const take = (cell) => {
      const i = spare.findIndex((el) => el.cell === cell);
      return spare.splice(Math.max(0, i), 1)[0] || make();
    };
    for (let cell = 0, hollow = count - tiles.length; cell < cols * rows; cell++) {
      const t = place.get(cell);
      if (t) list.push(dress(owner.get(t.id) || take(cell), t, cell, t.id === fresh));
      else if (hollow-- > 0) list.push(dress(take(cell), null, cell));
    }
    while (list.length < FEW) list.push(dress(take(-1), null, -1));
    for (const el of spare) el.remove();
    for (const el of list) if (!el.isConnected) root.append(el);
    scatter(floating && before.length > 0);
    fit();
    orderLater();
    const now = fresh && list.find((el) => el.tile && el.tile.id === fresh);
    if (now) flash(now, { from: 1, duration: 1500 }); // first the photo, then its colour
  }

  // For the keyboard and for screen readers the tiles are in reading order. Moving an element would stop
  // its flight, so this waits until all have landed. While they float, nobody can reach them anyway.
  let ordering = 0;
  const orderLater = () => { clearTimeout(ordering); ordering = setTimeout(order, 1800); };
  function order() {
    if (floating) return;
    const list = [...root.children].sort((a, b) => (a.cell < 0) - (b.cell < 0) || a.cell - b.cell), focus = document.activeElement;
    if (list.every((el, i) => root.children[i] === el)) return;
    root.append(...list);
    if (root.contains(focus)) focus.focus({ preventScroll: true });
  }

  // Makes the mosaic as large as its space (#wall) allows, with narrow gaps: the camera needs those.
  // Then works out for every tile where it belongs in the mosaic and where it floats (#cloud).
  function fit(jump = floating) {
    const w = $('wall').getBoundingClientRect(), c = $('cloud').getBoundingClientRect(), all = [...root.children];
    if (!w.width || !all.length) return;
    const rough = Math.min(MOST, w.width / (cols * 1.06 + 0.06), w.height / (rows * 1.06 + 0.06)), gap = Math.max(2, Math.round(rough * 0.055));
    const tile = Math.max(8, Math.floor(Math.min(MOST, (w.width - (cols + 1) * gap) / cols, (w.height - (rows + 1) * gap) / rows)));
    const wide = cols * tile + (cols + 1) * gap, high = rows * tile + (rows + 1) * gap;
    const x = Math.round(w.left + (w.width - wide) / 2), y = Math.round(w.top + (w.height - high) / 2);
    if (jump) root.classList.add('jump');
    for (const [name, v] of [['--tile', tile], ['--x', x], ['--y', y], ['--wide', wide], ['--high', high]]) home.style.setProperty(name, v + 'px');
    const list = places(c.width, c.height), most = Math.min(14, 340 / all.length);
    for (const el of all) {
      const s = list[el.spot % list.length], far = el.cell < 0, { style } = el;
      const hx = far ? x + (wide - tile) / 2 : x + gap + (el.cell % cols) * (tile + gap), hy = far ? y + (high - tile) / 2 : y + gap + Math.floor(el.cell / cols) * (tile + gap);
      style.setProperty('--home', `translate(${hx}px, ${hy}px) rotate(0deg) scale(1)`);
      style.setProperty('--fly', `translate(${(c.left + s.x - tile / 2).toFixed(1)}px, ${(c.top + s.y - tile / 2).toFixed(1)}px) rotate(${s.turn.toFixed(1)}deg) scale(${(s.s / tile).toFixed(4)})`);
      style.setProperty('--pale', s.pale);
      style.setProperty('--depth', 40 - el.spot);
      style.setProperty('--in', Math.round(Math.max(0, el.cell) * most) + 'ms');
      style.setProperty('--out', (el.spot % 7) * 18 + 'ms');
    }
    if (jump) { void root.offsetWidth; root.classList.remove('jump'); }
  }

  // up: into the air (start screen); otherwise together (mosaic).
  function fly(up) {
    if (up === floating) return;
    const faces = [...root.children].map((el) => el.firstChild), drift = faces.map((f) => getComputedStyle(f).transform);
    if (up) { scatter(false); fit(false); } else orderLater();
    void root.offsetWidth; // new elements first need to be where they start
    floating = up;
    home.classList.toggle('start', up);
    home.classList.toggle('mosaic', !up);
    root.inert = up;
    if (!up) faces.forEach((f, i) => { if (drift[i] !== 'none') f.animate([{ transform: drift[i] }, { transform: 'none' }], { duration: 700, easing: 'ease-out' }); });
  }

  // The four corners of a tile on the screen, also while it is turned or on its way.
  function corners(el) {
    const s = el.offsetWidth / 2, at = (e) => new DOMMatrix(getComputedStyle(e).transform), m = at(el).multiply(at(el.firstChild));
    return [[-s, -s], [s, -s], [s, s], [-s, s]].map(([x, y]) => [s + m.a * x + m.c * y + m.e, s + m.b * x + m.d * y + m.f]);
  }

  // All of them, by the id of the photo.
  const outlines = () => new Map([...root.children].filter((el) => el.tile).map((el) => [el.tile.id, corners(el)]));

  /* ---------- photos in the tiles ---------- */

  // Lets the photo of a tile show for a moment. from: how much of it can be seen right away, 0 to 1
  function flash(el, { from = 0, delay = 0, duration = 1900 } = {}) {
    const photo = el.firstChild.firstChild, { tile } = el;
    if (!tile || calm.matches || photo.getAnimations().length) return;
    photo.style.backgroundImage = `url("${tile.thumb}")`;
    photo.style.backgroundPosition = tile.focus || '';
    photo.animate([{ opacity: from }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { delay, duration, easing: 'ease-in-out' });
  }

  const filled = () => [...root.children].filter((el) => el.tile && el.cell >= 0);

  // All of them one after the other, in a wave from corner to corner.
  function wave() {
    for (const el of filled()) flash(el, { delay: 95 * (el.cell % cols + Math.floor(el.cell / cols)), duration: 1700 });
  }

  // One tile by chance, but not the one with the photo `never`.
  function wink(never) {
    const list = filled().filter((el) => el.tile.id !== never);
    if (list.length) flash(list[Math.floor(Math.random() * list.length)], { duration: 2400 });
  }

  // A mouse that moves over the mosaic leaves a trail of photos.
  root.addEventListener('pointerover', (e) => {
    const el = e.pointerType === 'mouse' && !floating && e.target.closest('.tile');
    if (el) flash(el, { duration: 1500 });
  });

  root.addEventListener('animationend', (e) => { if (e.animationName === 'land') e.target.parentElement.classList.remove('fresh'); });
  root.inert = true;

  return { show, fit, fly, wave, wink, corners, outlines, get floating() { return floating; } };
})();
