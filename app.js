/* The main screen: the mosaic, adding photos, and the sheet with photos and settings. */
'use strict';
/* global Pipeline, DemoSet, Library, Viewer, Scan */

const $ = (id) => document.getElementById(id);

const settings = { color: 'kmeans', arrangement: 'chrono', cols: 0 };
let own = [];   // the user's photos
let demo = [];  // example photos, shown until there are own ones
let mosaic = { tiles: [], cols: 1, rows: 1, wide: false };

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/* ---------- settings ---------- */

function adopt(s) {
  if (['kmeans', 'saturated', 'average'].includes(s.color)) settings.color = s.color;
  if (['chrono', 'colorflow'].includes(s.arrangement)) settings.arrangement = s.arrangement;
  settings.cols = [3, 4, 5, 6, 7, 8].includes(+s.cols) ? +s.cols : 0;
}

function saveSettings() {
  try { localStorage.setItem('mm.settings', JSON.stringify(settings)); } catch (e) { console.warn('settings not saved', e); }
}

/* ---------- the mosaic ---------- */

const corners = (el) => {
  const r = el.getBoundingClientRect();
  return [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]];
};

// The small pictures are needed for drawing, so they are loaded in advance. Leaves out damaged ones.
async function withSmall(photos) {
  await Promise.all(photos.map(async (p) => { p.small = await Library.loadImage(p.thumb).catch(() => null); }));
  return photos.filter((p) => p.small);
}

// Draws the mosaic, with the example photos if there are no others.
async function refresh() {
  if (!own.length && !demo.length) demo = await withSmall(DemoSet.generate(Pipeline));
  render();
}

const arrange = (cols) => Pipeline.buildTiles(own.length ? own : demo, { ...settings, cols });

// A laptop shows the mosaic wide, a phone upright, unless the number of columns was chosen.
function isWide() {
  const { width, height } = $('wall').getBoundingClientRect();
  return width > 1.1 * height;
}

// fresh: id of a photo that was just added; expect: number of tiles there will be in the end.
function render({ fresh = '', expect = 0 } = {}) {
  const have = own.length || expect ? own.length : demo.length, n = Math.max(have, expect), wide = isWide();
  const [cols, rows] = Pipeline.gridDims(n, settings.cols, wide);
  mosaic = { tiles: have ? arrange(cols).tiles : [], cols, rows, wide };
  const cells = new Map(mosaic.tiles.map((t) => [t.row * cols + t.col, t])), items = [];
  for (let i = 0, ghosts = n - have; i < cols * rows; i++) {
    const t = cells.get(i);
    if (!t && ghosts-- <= 0) continue;
    const el = document.createElement(t ? 'button' : 'div');
    el.style.gridArea = `${Math.floor(i / cols) + 1} / ${(i % cols) + 1}`;
    if (t) {
      el.type = 'button';
      el.className = t.id === fresh ? 'tile fresh' : 'tile';
      el.style.setProperty('--colour', t.hex);
      el.setAttribute('aria-label', t.caption || (t.date ? 'Photo from ' + t.date.slice(0, 10) : `Photo ${i + 1}`));
      el.addEventListener('click', () => Viewer.open(t, corners(el), { home: () => (el.isConnected ? corners(el) : null) }));
    } else {
      el.className = 'ghost';
    }
    items.push(el);
  }
  $('mosaic').replaceChildren(...items);
  fit();
  if (!expect) $('status').textContent = own.length ? plural(own.length, 'photo') : 'Example mosaic. Add your own photos to begin.';
  if (!$('sheet').hidden) fillSheet();
}

// Square tiles, as large as the free space allows, with narrow gaps: the camera needs those.
function fit() {
  if (mosaic.wide !== isWide() && !document.body.classList.contains('busy')) { render(); return; }
  const { cols, rows } = mosaic, { width, height } = $('wall').getBoundingClientRect();
  const rough = Math.min(240, width / (cols * 1.06 + 0.06), height / (rows * 1.06 + 0.06)), gap = Math.max(2, Math.round(rough * 0.055));
  const tile = Math.max(8, Math.floor(Math.min(240, (width - (cols + 1) * gap) / cols, (height - (rows + 1) * gap) / rows)));
  const { style } = $('mosaic');
  style.setProperty('--tile', tile + 'px');
  style.setProperty('--gap', gap + 'px');
  style.gridTemplateColumns = `repeat(${cols}, ${tile}px)`;
}

/* ---------- adding photos ---------- */

const same = (a, b) => a.w === b.w && a.h === b.h && JSON.stringify(a.palette) === JSON.stringify(b.palette);

// Turns pictures into tiles one by one. list: [{ make: () => Promise of a record }]
async function build(list) {
  const result = { double: 0, bad: 0, unsaved: 0 }, expect = own.length + list.length;
  $('toast').hidden = true; // with an "Undo" that would no longer fit
  document.body.classList.add('busy');
  render({ expect });
  for (let i = 0; i < list.length; i++) {
    $('status').textContent = `Making tiles: ${i + 1} of ${list.length}`;
    try {
      const rec = await list[i].make();
      if (own.some((p) => same(p, rec))) { result.double++; continue; }
      const { photo, saved } = await Library.put(rec);
      if (!saved) result.unsaved++;
      photo.small = await Library.loadImage(photo.thumb);
      own = [...own, photo].sort(Library.byDate);
      render({ fresh: photo.id, expect });
    } catch (e) { console.warn('photo skipped', e); result.bad++; }
  }
  document.body.classList.remove('busy');
  await refresh();
  if (own.length && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return result;
}

async function addFiles(files) {
  const pictures = files.filter(Library.isPicture), chosen = pictures.slice(0, Library.MAX - own.length);
  if (!chosen.length) { toast('No photos in that selection.'); return; }
  const dated = await Promise.all(chosen.map(async (file, order) => ({ file, order, date: await Library.takenAt(file) })));
  const before = own.length, { double, bad, unsaved } = await build(dated.sort(Library.byDate).map(({ file, date }) => ({ make: () => Library.fromFile(file, date) })));
  const left = pictures.length - chosen.length, notes = [];
  if (left) notes.push(`A mosaic holds ${Library.MAX} photos, so ${left} ${left === 1 ? 'was' : 'were'} left out.`);
  if (double) notes.push(`${plural(double, 'photo was', 'photos were')} already in the mosaic.`);
  if (bad) notes.push(`${plural(bad, 'file')} could not be read.`);
  if (unsaved) notes.push('This browser does not keep photos: they are gone when you close the page.');
  if (notes.length) toast(notes.join(' '));
  else if (before < 9 && own.length >= 9) toast('Your mosaic is ready. To scan it, print it or show it on another screen.', 'Save picture', savePicture);
}

$('files').addEventListener('change', (e) => {
  const files = [...e.target.files]; // a copy, because the next line empties the original list
  e.target.value = '';
  if (files.length) addFiles(files);
});

$('add').addEventListener('click', (e) => {
  if (own.length < Library.MAX) return;
  e.preventDefault();
  sheet(true, true);
  toast(`Your mosaic is full (${Library.MAX} photos). Remove some to add others.`);
});

/* ---------- photos and settings ---------- */

let spread = false; // are all photos laid out, or do they lie in a pile?

function sheet(show, all = false) {
  if (show) { spread = all; fillSheet(); }
  $('sheet').hidden = !show;
  $('thumbs').parentElement.scrollTop = 0;
  // a moment later, when the main screen is no longer inert (see "views on top of each other")
  setTimeout(() => (show ? $('sheet-close') : $('edit')).focus({ preventScroll: true }));
}

// When things in the sheet move, the second half of a double tap would hit what is there now.
let quiet = 0;
const settle = () => { quiet = performance.now() + 400; };
$('sheet').addEventListener('click', (e) => { if (performance.now() < quiet) { e.preventDefault(); e.stopPropagation(); } }, true);

function fillSheet() {
  $('sheet-title').textContent = own.length ? 'Your photos' : 'Example photos';
  $('count').textContent = own.length ? `${own.length} of ${Library.MAX}` : 'They disappear when you add your own.';
  $('thumbs').replaceChildren(...own.map((p, i) => {
    const li = document.createElement('li'), img = document.createElement('img'), b = document.createElement('button');
    img.src = p.thumb;
    img.alt = p.caption || (p.date ? 'Photo from ' + p.date.slice(0, 10) : 'Photo');
    b.type = 'button';
    b.setAttribute('aria-label', 'Remove: ' + img.alt);
    b.addEventListener('click', () => removePhoto(p));
    li.style.zIndex = own.length - i; // in the pile, the first one lies on top
    li.append(img, b);
    return li;
  }));
  pile();
  for (const name of ['color', 'arrangement']) document.querySelector(`input[name="${name}"][value="${settings[name]}"]`).checked = true;
  $('cols').value = settings.cols;
  $('export').hidden = $('clear').hidden = !own.length;
}

// More than four photos lie in a pile until it is tapped.
function pile() {
  const n = own.length, many = n > 4, piled = many && !spread;
  $('thumbs').classList.toggle('pile', piled);
  $('thumbs').dataset.more = n > 5 ? `+${n - 5}` : '';
  $('all').hidden = !many;
  $('all').setAttribute('aria-expanded', !piled);
  $('all').firstElementChild.textContent = piled ? `Show all ${n} photos` : 'Show fewer';
}

// Lays all photos out, or piles them up again. Each one glides from its old place to the new one.
function lay(all) {
  settle();
  const list = $('thumbs'), panel = list.parentElement, cards = [...list.children];
  const measure = () => ({
    height: list.offsetHeight,
    cards: cards.map((c) => ({ x: c.offsetLeft + c.offsetWidth / 2, y: c.offsetTop + c.offsetHeight / 2 - panel.scrollTop, w: c.offsetWidth, turn: getComputedStyle(c).rotate })),
  });
  for (const a of list.getAnimations({ subtree: true })) a.cancel(); // from a tap just before
  const from = measure();
  spread = all;
  pile();
  if (!all) panel.scrollTop = 0;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const to = measure(), time = { duration: 480, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
  list.animate([{ height: from.height + 'px' }, { height: to.height + 'px' }], time);
  cards.forEach((card, i) => {
    const a = from.cards[i], b = to.cards[i];
    card.animate([
      { translate: `${a.x - b.x}px ${a.y - b.y}px`, scale: a.w / b.w, rotate: a.turn },
      { translate: '0px 0px', scale: 1, rotate: b.turn },
    ], { ...time, delay: all ? Math.min(i, 20) * 9 : 0, fill: 'backwards' });
  });
}

async function removePhoto(photo) {
  settle();
  const rec = await Library.get(photo.id).catch(() => null);
  own = own.filter((p) => p !== photo);
  await refresh();
  settle();
  await Library.remove(photo.id).catch((e) => console.warn('not removed', e));
  toast('Photo removed', 'Undo', async () => {
    if (rec) await Library.put(rec);
    own = [...own, photo].sort(Library.byDate);
    render();
  });
}

async function removeAll() {
  own = [];
  await Library.clear().catch((e) => console.warn('not removed', e));
}

for (const input of document.querySelectorAll('fieldset input')) {
  input.addEventListener('change', () => { settings[input.name] = input.value; saveSettings(); render(); });
}
$('cols').addEventListener('change', (e) => { settings.cols = +e.target.value; saveSettings(); render(); });
$('edit').addEventListener('click', () => sheet(true));
$('sheet-close').addEventListener('click', () => sheet(false));
$('all').addEventListener('click', () => lay(!spread));
$('thumbs').addEventListener('click', () => { if ($('thumbs').classList.contains('pile')) lay(true); });
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) sheet(false); });
$('clear').addEventListener('click', () => {
  if (window.confirm(`Remove all ${own.length} photos from the app? The originals stay in your photo library.`)) removeAll().then(refresh);
});

/* ---------- picture and file ---------- */

// On a phone through the share menu (save, AirDrop, mail), on a computer as a download.
async function hand(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) {
      if (e.name === 'AbortError') return;
      // preparing the file took so long that the phone wants another tap
      if (e.name === 'NotAllowedError') { toast('The file is ready.', 'Save', () => hand(blob, name)); return; }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// The mosaic as a flat picture, to print it or to show it on another screen and scan it there.
function picture() {
  const { tiles, cols, rows } = mosaic, tile = Math.floor(2400 / (Math.max(cols, rows) * 1.06)), gap = Math.round(tile * 0.055);
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = cols * tile + (cols + 1) * gap; c.height = rows * tile + (rows + 1) * gap;
  g.fillRect(0, 0, c.width, c.height);
  for (const t of tiles) { g.fillStyle = t.hex; g.fillRect(gap + t.col * (tile + gap), gap + t.row * (tile + gap), tile, tile); }
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

const savePicture = async () => hand(await picture(), 'memory-mosaic.png');
$('save-picture').addEventListener('click', savePicture);
$('export').addEventListener('click', async () => hand(await Library.pack(own.map((p) => p.id), settings), 'memory-mosaic.json'));

$('import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data = null;
  try { data = JSON.parse(await file.text()); } catch (err) { /* handled below */ }
  const photos = data && Array.isArray(data.photos) ? data.photos.filter((p) => p && /^data:image\//.test(p.src)).slice(0, Library.MAX) : [];
  if (!photos.length) { toast('That file does not come from Memory Mosaic.'); return; }
  if (own.length && !window.confirm(`Replace the ${plural(own.length, 'photo')} in the app with the ${photos.length} from the file?`)) return;
  await removeAll();
  adopt(data.settings || {});
  saveSettings();
  sheet(false);
  const text = (v) => (typeof v === 'string' ? v : '');
  const { bad } = await build(photos.map((p) => ({
    make: async () => Library.fromImage(await Library.loadImage(p.src), { name: text(p.name), date: text(p.date), caption: text(p.caption) }),
  })));
  if (bad) toast(`${plural(bad, 'photo')} in the file could not be read.`);
});

/* ---------- messages ---------- */

let toastTimer = 0;
function toast(text, action = '', work = null) {
  clearTimeout(toastTimer);
  $('t-text').textContent = text;
  $('t-action').hidden = !action;
  $('t-action').textContent = action;
  $('t-action').onclick = () => { $('toast').hidden = true; work(); };
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, Math.max(5000, text.length * 75));
}

/* ---------- views on top of each other ---------- */

$('scan-open').addEventListener('click', () => {
  $('toast').hidden = true;
  if (mosaic.tiles.length < 9) { toast('Scanning needs at least 9 photos: the camera recognises the mosaic by its colours.'); return; }
  // the mosaic in front of the camera may be on another screen, turned the other way
  const n = mosaic.tiles.length, columns = new Set([mosaic.cols, Pipeline.gridDims(n)[0], Pipeline.gridDims(n, 0, true)[0]]);
  Scan.open(...[...columns].map(arrange)).catch((e) => toast(e.message));
});

// What lies underneath an open view must not be reachable by keyboard or screen reader.
const layers = [$('sheet'), $('scan'), $('viewer')];
const cover = new MutationObserver(() => {
  $('home').inert = layers.some((l) => !l.hidden);
  $('scan').inert = !$('viewer').hidden;
  if (!$('viewer').hidden) $('toast').hidden = true;
});
for (const l of layers) cover.observe(l, { attributes: true, attributeFilter: ['hidden'] });

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (Viewer.isOpen) Viewer.back();
  else if (Scan.isOpen) Scan.close();
  else if (!$('sheet').hidden) sheet(false);
});

/* ---------- start ---------- */

// Photos from the first version of the app, which kept them in a much smaller storage.
async function moveOldPhotos() {
  let old = null;
  try { old = JSON.parse(localStorage.getItem('mm.photos')); } catch (e) { /* nothing usable */ }
  if (!Array.isArray(old) || !old.length) return;
  const { bad, unsaved } = await build(old.slice(0, Library.MAX - own.length).map((p) => ({
    make: async () => Library.fromImage(await Library.loadImage(p.src), { name: p.name || '', date: p.date || '', caption: p.caption || '' }),
  })));
  if (!bad && !unsaved) localStorage.removeItem('mm.photos');
}

(async function start() {
  try { adopt(JSON.parse(localStorage.getItem('mm.settings')) || {}); } catch (e) { /* first visit */ }
  try { own = await withSmall(await Library.all()); } catch (e) { console.warn('stored photos not available', e); }
  await refresh();
  new ResizeObserver(fit).observe($('wall'));
  await moveOldPhotos();
})();
