/* The app: start screen and mosaic, creating a mosaic, and the sheets with photos and settings. */
'use strict';
/* global Pipeline, DemoSet, Library, Wall, Viewer, Scan */

const $ = (id) => document.getElementById(id);

const PLAIN = { color: 'kmeans', arrangement: 'chrono', cols: 0 };
const settings = { ...PLAIN };
const demo = DemoSet.photos; // the example, shown while there are no own photos
let own = [];                // the user's photos
let mosaic = { tiles: [], cols: 1, rows: 1, wide: false };
let busy = false;            // a mosaic is being made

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

// Loads the small pictures, which the camera view and the photo view need at once. Returns the photos
// that can be read.
async function preload(photos) {
  await Promise.all(photos.map(async ({ mem, thumb }) => { mem.small = mem.small || await Library.loadImage(thumb).catch(() => null); }));
  return photos.filter((p) => p.mem.small);
}

// The example looks the same on every device, or one could not scan it from another screen.
function arrange(cols) {
  const made = Pipeline.buildTiles(own.length ? own : demo, { ...(own.length ? settings : PLAIN), cols }), of = made.tiles.length;
  made.tiles.forEach((t, i) => { t.nr = i + 1; t.of = of; });
  return made;
}

// A laptop shows the mosaic wide, a phone upright, unless the number of columns was chosen.
function isWide() {
  const { width, height } = $('wall').getBoundingClientRect();
  return width > 1.1 * height;
}

const years = (photos) => {
  const list = photos.filter((p) => p.date).map((p) => p.date.slice(0, 4)).sort(), first = list[0], last = list[list.length - 1];
  return first ? `, ${first === last ? first : `${first}–${last}`}` : '';
};

// Puts the tiles on the screen, those of the example if there are no own photos.
// fresh: id of a photo that was just read; expect: number of tiles there will be in the end.
function render({ fresh = '', expect = 0 } = {}) {
  const mine = own.length || expect, have = mine ? own.length : demo.length, n = Math.max(have, expect), wide = isWide();
  const [cols, rows] = Pipeline.gridDims(n, mine ? settings.cols : 0, wide);
  mosaic = { tiles: have ? arrange(cols).tiles : [], cols, rows, wide };
  Wall.show(mosaic.tiles, cols, rows, n, fresh);
  if (expect) return;
  $('home').classList.toggle('empty', !own.length);
  $('amount').textContent = plural(own.length, 'photo');
  $('more').textContent = own.length ? 'Settings' : 'How it works';
  $('status').textContent = own.length ? plural(own.length, 'photo') + years(own) : `Example mosaic, ${demo.length} pictures`;
  // the still tile has the colour of a light tile of the mosaic, so that dark letters can be read on it
  const light = own.length ? mosaic.tiles.filter((t) => t.lab[0] > 66).sort((a, b) => Math.hypot(b.lab[1], b.lab[2]) - Math.hypot(a.lab[1], a.lab[2]))[0] : null;
  $('scan-open').style.setProperty('--colour', light ? light.hex : '#f6ccb3');
  if (!$('sheet').hidden) fillSheet();
}

// Fits the tiles again when the space for them has changed, for example because the phone was turned.
const space = () => ['wall', 'cloud'].map((id) => { const r = $(id).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }).join();
let fitted = '';
function resized() {
  const now = space();
  if (now === fitted) return; // a needless fit would stop tiles that are on their way
  fitted = now;
  if (mosaic.wide !== isWide() && !busy) render(); else Wall.fit(true);
}

// start: the tiles float above the menu. Otherwise they come together as the mosaic.
function go(start) {
  if (start === Wall.floating) return;
  $('toast').hidden = true;
  if (!start && !own.length && !busy) preload(demo);
  Wall.fly(start);
  $(start ? (own.length ? 'to-mosaic' : 'to-example') : 'to-start').focus({ preventScroll: true });
}

$('to-mosaic').addEventListener('click', () => go(false));
$('to-example').addEventListener('click', () => go(false));
$('to-start').addEventListener('click', () => go(true));
$('cloud').addEventListener('click', () => { if (own.length) go(false); });
$('mosaic').addEventListener('click', (e) => {
  const el = e.target.closest('.tile');
  if (el && el.tile) Viewer.open(el.tile, Wall.corners(el), { home: () => (el.isConnected ? Wall.corners(el) : null) });
});

/* ---------- creating a mosaic ---------- */

const same = (a, b) => a.w === b.w && a.h === b.h && JSON.stringify(a.palette) === JSON.stringify(b.palette);

// Turns pictures into tiles one by one, in front of the user's eyes: hollow tiles fly together and get
// their colours. list: [{ make: () => Promise of a record }]; anew: the photos in the app make room.
async function build(list, anew = false) {
  const result = { double: 0, bad: 0, unsaved: 0 }, old = anew ? own : [];
  if (anew) { leave(old); own = []; }
  const expect = own.length + list.length;
  $('toast').hidden = true; // with an "Undo" that would no longer fit
  busy = true;
  document.body.classList.add('busy');
  $('status').textContent = 'Making tiles';
  render({ expect });
  go(false);
  for (let i = 0; i < list.length; i++) {
    $('status').textContent = `Making tiles: ${i + 1} of ${list.length}`;
    try {
      const rec = await list[i].make();
      if (own.some((p) => same(p, rec))) { result.double++; continue; }
      const { photo, saved } = await Library.put(rec);
      if (!saved) result.unsaved++;
      photo.mem.small = await Library.loadImage(photo.thumb);
      own = [...own, photo].sort(Library.byDate);
      render({ fresh: photo.id, expect });
    } catch (e) { console.warn('photo skipped', e); result.bad++; }
  }
  if (anew && !own.length) own = old; // nothing could be read: everything stays as it was
  else if (anew) await Library.remove(...old.map((p) => p.id)).catch((e) => console.warn('not removed', e));
  leave([]);
  busy = false;
  document.body.classList.remove('busy');
  render();
  if (!own.length) go(true);
  if (own.length && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return result;
}

// Remembers which photos make room for new ones, in case the app is closed before that is finished.
function leave(photos) {
  try {
    if (photos.length) localStorage.setItem('mm.leaving', JSON.stringify(photos.map((p) => p.id)));
    else localStorage.removeItem('mm.leaving');
  } catch (e) { /* then an unfinished mosaic is mixed with the old one */ }
}

// After such an interruption the old mosaic comes back, as if nothing had happened.
async function recover(photos) {
  let old = [];
  try { old = JSON.parse(localStorage.getItem('mm.leaving')) || []; } catch (e) { /* nothing was interrupted */ }
  if (!photos.some((p) => old.includes(p.id))) { leave([]); return photos; }
  await Library.remove(...photos.filter((p) => !old.includes(p.id)).map((p) => p.id));
  leave([]);
  return photos.filter((p) => old.includes(p.id));
}

async function create(files, anew) {
  const pictures = files.filter(Library.isPicture), chosen = pictures.slice(0, Library.MAX - (anew ? 0 : own.length));
  if (busy) return;
  sheet('');
  if (!chosen.length) { toast('No photos in that selection.'); return; }
  const before = anew ? 0 : own.length, dated = await Promise.all(chosen.map(async (file, order) => ({ file, order, date: await Library.takenAt(file) })));
  const { double, bad, unsaved } = await build(dated.sort(Library.byDate).map(({ file, date }) => ({ make: () => Library.fromFile(file, date) })), anew);
  const left = pictures.length - chosen.length, notes = [];
  if (left) notes.push(`A mosaic holds ${Library.MAX} photos, so ${left} ${left === 1 ? 'was' : 'were'} left out.`);
  if (double) notes.push(`${plural(double, 'photo was', 'photos were')} already in the mosaic.`);
  if (bad) notes.push(`${plural(bad, 'file')} could not be read.`);
  if (unsaved) notes.push('This browser does not keep photos: they are gone when you close the page.');
  if (notes.length) toast(notes.join(' '));
  else if (before < 9 && own.length >= 9) toast('Your mosaic is ready. To scan it, print it or show it on another screen.', 'Save picture', savePicture);
}

for (const [id, anew] of [['files', false], ['files-new', true], ['files-add', false], ['files-more', false]]) {
  $(id).addEventListener('change', (e) => {
    const files = [...e.target.files]; // a copy, because the next line empties the original list
    e.target.value = '';
    if (files.length) create(files, anew);
  });
}

// There is a mosaic already: start a new one or add to it?
$('create').addEventListener('click', () => {
  const room = Library.MAX - own.length;
  $('new-note').textContent = `The ${plural(own.length, 'photo')} of this mosaic ${own.length === 1 ? 'leaves' : 'leave'} the app. Your photo library stays as it is.`;
  $('add-note').textContent = room ? `There is room for ${room} more.` : `It is full, with ${own.length} photos.`;
  sheet('choice');
});

// Full: show the photos instead, so that some can be removed.
for (const id of ['files-add', 'files-more']) {
  $(id).parentElement.addEventListener('click', (e) => {
    if (own.length < Library.MAX) return;
    e.preventDefault();
    go(false);
    sheet('sheet', true);
    toast(`Your mosaic is full (${Library.MAX} photos). Remove some to add others.`);
  });
}

/* ---------- sheets ---------- */

const sheets = ['choice', 'sheet', 'about'];
let opener = null;    // the button that opened the sheet
let spread = false;   // are all photos laid out, or do they lie in a pile?

// Shows one sheet, or none. all: with every photo laid out.
function sheet(name, all = false) {
  const open = sheets.find((id) => !$(id).hidden);
  if (!name && !open) return;
  if (!open) opener = document.activeElement;
  if (name) $('toast').hidden = true;
  if (name === 'sheet') { spread = all; fillSheet(); }
  if (name === 'about') {
    $('about-title').textContent = $('more').textContent;
    $('export').hidden = $('clear').hidden = !own.length;
  }
  for (const id of sheets) $(id).hidden = id !== name;
  if (name) $(name).firstElementChild.scrollTop = 0;
  // a moment later, when the main screen is no longer inert (see "views on top of each other")
  setTimeout(() => { const to = name ? $(name).querySelector('.close') : opener; if (to && to.isConnected) to.focus({ preventScroll: true }); });
}

for (const id of sheets) {
  $(id).querySelector('.close').addEventListener('click', () => sheet(''));
  $(id).addEventListener('click', (e) => { if (e.target === $(id)) sheet(''); });
}
$('edit').addEventListener('click', () => sheet('sheet'));
$('more').addEventListener('click', () => sheet('about'));

// When things in the sheet move, the second half of a double tap would hit what is there now.
let quiet = 0;
const settle = () => { quiet = performance.now() + 400; };
$('sheet').addEventListener('click', (e) => { if (performance.now() < quiet) { e.preventDefault(); e.stopPropagation(); } }, true);

function fillSheet() {
  $('count').textContent = `${own.length} of ${Library.MAX}`;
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
  render();
  if (!own.length) { sheet(''); go(true); }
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
$('all').addEventListener('click', () => lay(!spread));
$('thumbs').addEventListener('click', () => { if ($('thumbs').classList.contains('pile')) lay(true); });
$('clear').addEventListener('click', async () => {
  if (!window.confirm(`Remove all ${own.length} photos from the app? The originals stay in your photo library.`)) return;
  await removeAll();
  sheet('');
  render();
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
  if (!file || busy) return;
  let data = null;
  try { data = JSON.parse(await file.text()); } catch (err) { /* handled below */ }
  const photos = data && Array.isArray(data.photos) ? data.photos.filter((p) => p && /^data:image\//.test(p.src)).slice(0, Library.MAX) : [];
  if (!photos.length) { toast('That file does not come from Memory Mosaic.'); return; }
  if (own.length && !window.confirm(`Replace the ${plural(own.length, 'photo')} in the app with the ${photos.length} from the file?`)) return;
  sheet('');
  adopt(data.settings || {});
  saveSettings();
  const text = (v) => (typeof v === 'string' ? v : '');
  const { bad } = await build(photos.map((p) => ({
    make: async () => Library.fromImage(await Library.loadImage(p.src), { name: text(p.name), date: text(p.date), caption: text(p.caption) }),
  })), true);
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
  const n = mosaic.tiles.length;
  $('toast').hidden = true;
  if (n < 9) { toast(`Scan needs at least 9 photos. Add ${9 - n} more.`); return; }
  // the mosaic in front of the camera may be on another screen, turned the other way
  const columns = new Set([mosaic.cols, Pipeline.gridDims(n)[0], Pipeline.gridDims(n, 0, true)[0]]);
  Scan.open([...columns].map(arrange), Wall.outlines()).catch((e) => toast(e.message));
});

// What lies underneath an open view must not be reachable by keyboard or screen reader.
const layers = [...sheets, 'scan', 'viewer'].map($);
let camera = false;
const cover = new MutationObserver(() => {
  $('home').inert = layers.some((l) => !l.hidden);
  $('scan').inert = !$('viewer').hidden;
  if (!$('viewer').hidden) $('toast').hidden = true;
  if (camera && $('scan').hidden) $('home').animate([{ opacity: 0 }, { opacity: 1 }], 400); // back from the camera
  camera = !$('scan').hidden;
});
for (const l of layers) cover.observe(l, { attributes: true, attributeFilter: ['hidden'] });

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (Viewer.isOpen) Viewer.back();
  else if (Scan.isOpen) Scan.close();
  else if (sheets.some((id) => !$(id).hidden)) sheet('');
  else if (!busy) go(true);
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
  try { own = await recover(await Library.all()); } catch (e) { console.warn('stored photos not available', e); }
  render();
  fitted = space();
  const watch = new ResizeObserver(resized);
  for (const id of ['home', 'wall', 'cloud']) watch.observe($(id));
  requestAnimationFrame(() => $('home').classList.remove('waking'));
  const good = await preload(own);
  if (good.length < own.length && !busy) { own = good; render(); } // without damaged ones
  await moveOldPhotos();
})();
