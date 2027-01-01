/* The app: start screen and mosaic, the example, creating mosaics, and the sheets. */
'use strict';
/* global Pipeline, DemoSet, Library, Wall, Viewer, Scan */

const $ = (id) => document.getElementById(id);

const PLAIN = { color: 'kmeans', arrangement: 'chrono', cols: 0 };
const demo = DemoSet.photos;

let place = 'start';  // what the screen shows: 'start', 'mosaic' (the open one) or 'example'
let photos = [];      // all photos of the user; `set` is the id of the mosaic a photo belongs to
let current = '';     // the open mosaic, by its id. A new one exists only here until it has photos
let own = [];         // the photos of the open mosaic
let saved = {};       // the settings of every mosaic, by its id
let mosaic = { tiles: [], cols: 1, rows: 1, wide: false }; // what the tiles show now
let busy = false;     // tiles are being made

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/* ---------- settings ---------- */

function recall(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
}

function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { console.warn('not remembered', key, e); }
}

// The settings of a mosaic, or the normal ones where something is missing or wrong.
function settingsOf(id) {
  const s = (id && saved[id]) || {}, one = (value, ...allowed) => (allowed.includes(value) ? value : allowed[0]);
  return { color: one(s.color, 'kmeans', 'saturated', 'average'), arrangement: one(s.arrangement, 'chrono', 'colorflow'), cols: one(+s.cols, 0, 3, 4, 5, 6, 7, 8) };
}

/* ---------- the user's mosaics ---------- */

// All of them as lists of photos, the oldest first.
function sets() {
  const lists = new Map(), age = (list) => Math.min(...list.map((p) => p.order));
  for (const p of photos) lists.set(p.set, [...(lists.get(p.set) || []), p]);
  return [...lists.values()].sort((a, b) => age(a) - age(b));
}

function pick(id) {
  current = id;
  own = photos.filter((p) => p.set === id);
  if (own.length) remember('mm.current', id);
  preload(own);
}

// The one that was open last, otherwise the newest.
function latest() {
  const ids = sets().map((list) => list[0].set), last = recall('mm.current');
  return ids.includes(last) ? last : ids.pop() || '';
}

// Replaces the list of all photos.
function keep(list) {
  photos = list.sort(Library.byDate);
  own = photos.filter((p) => p.set === current);
}

// Loads the small pictures, which the camera view and the photo view need at once. Returns the photos
// that can be read.
async function preload(list) {
  await Promise.all(list.map(async ({ mem, thumb }) => { mem.small = mem.small || await Library.loadImage(thumb).catch(() => null); }));
  return list.filter((p) => p.mem.small);
}

/* ---------- on the screen ---------- */

// The example looks the same on every device, or one could not scan it from another screen.
function arrange(list, cols) {
  const made = Pipeline.buildTiles(list, { ...(list === demo ? PLAIN : settingsOf(list[0].set)), cols }), of = made.tiles.length;
  made.tiles.forEach((t, i) => { t.nr = i + 1; t.of = of; });
  return made;
}

// A laptop shows a mosaic wide, a phone upright, unless the number of columns was chosen.
function isWide() {
  const { width, height } = $('wall').getBoundingClientRect();
  return width > 1.1 * height;
}

const years = (list) => {
  const all = list.filter((p) => p.date).map((p) => p.date.slice(0, 4)).sort(), first = all[0], last = all[all.length - 1];
  return first ? `, ${first === last ? first : `${first}–${last}`}` : '';
};

// The words above the mosaic.
function say(title, status) {
  if ($('title').textContent !== title && place !== 'start') $('title').animate([{ opacity: 0 }, { opacity: 1 }], 500);
  $('title').textContent = title;
  $('status').textContent = status;
}

// Puts the tiles on the screen: of the open mosaic, of the example, or hollow ones for a new mosaic.
// fresh: id of a photo that was just read; expect: number of tiles there will be in the end.
function render({ fresh = '', expect = 0 } = {}) {
  const sample = place === 'example' || (place === 'start' && !own.length), list = sample ? demo : own, { classList } = $('home');
  const n = Math.max(list.length, expect), many = sets().length;
  classList.toggle('empty', !photos.length);
  classList.toggle('example', place === 'example');
  classList.toggle('blank', !n);
  classList.toggle('few', n < 9);
  $('whose').textContent = many > 1 ? 'Your mosaics' : 'Your mosaic';
  $('amount').textContent = many > 1 ? many : plural(own.length, 'photo');
  if (place === 'example') ask();
  else if (!n) say('New mosaic', `Choose 9 to ${Library.MAX} photos. Each one becomes a tile.`);
  else if (!expect) say('Your mosaic', n < 9 ? `${plural(n, 'photo')}. Add ${9 - n} more to scan it.` : plural(n, 'photo') + years(own));

  const wide = isWide(), [cols, rows] = Pipeline.gridDims(n || demo.length, sample ? 0 : settingsOf(current).cols, wide);
  mosaic = { tiles: list.length ? arrange(list, cols).tiles : [], cols, rows, wide };
  Wall.show(mosaic.tiles, cols, rows, n || demo.length, fresh);
  fitted = space();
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

// start: the tiles float above the menu. Otherwise they come together.
function go(where) {
  if (busy) return;
  place = where;
  if (where === 'start' && !own.length) pick(latest());
  $('toast').hidden = true;
  render();
  Wall.fly(where === 'start');
  tease(true);
  $(where !== 'start' ? 'to-start' : own.length ? 'to-mosaic' : 'to-example').focus({ preventScroll: true });
}

function startNew() {
  if (busy) return;
  pick('m' + Date.now());
  go('mosaic');
}

for (const id of ['create-first', 'create', 'create-own']) $(id).addEventListener('click', startNew);
$('to-mosaic').addEventListener('click', () => { if (sets().length > 1) sheet('shelf'); else go('mosaic'); });
$('to-example').addEventListener('click', () => go('example'));
$('to-start').addEventListener('click', () => go('start'));
$('cloud').addEventListener('click', () => go(own.length ? 'mosaic' : 'example'));

$('mosaic').addEventListener('click', (e) => {
  const el = e.target.closest('.tile'), tile = el && el.tile;
  if (tile) Viewer.open(tile, Wall.corners(el), { home: () => (el.isConnected ? Wall.corners(el) : null), ...(place === 'example' ? answer(tile) : {}) });
});

/* ---------- the example: a little game that makes people tap the tiles ---------- */

let found = 0;     // how many of the photos have been found
let teaser = 0;    // timer
let touched = 0;   // when somebody last touched the example

const wanted = () => DemoSet.ask[found];

function ask() {
  if (wanted()) say(`Find the ${wanted().name}`, 'Every colour hides a photo. Tap a tile.');
  else say('You found them all', 'Now make a mosaic with your own photos.');
  [...$('finds').children].forEach((el, i) => el.classList.toggle('on', i < found));
}

// What the photo view says about a photo of the example, and what happens after it.
function answer(tile) {
  const { id, name } = wanted() || {}, hit = tile.id === id;
  return {
    note: hit ? `You found ${name.endsWith('s') ? 'them' : 'it'}!` : name && `Keep looking for the ${name}.`,
    onClose() { if (hit) { found++; ask(); } touched = performance.now(); tease(); },
  };
}

// Photos show up in the tiles for a moment: first all of them in a wave, then now and then one. This ends
// after a while, so that the example can be scanned from another screen.
async function tease(begin = false) {
  clearTimeout(teaser);
  if (place !== 'example') return;
  if (begin) { touched = performance.now(); await preload(demo); clearTimeout(teaser); }
  teaser = setTimeout(() => {
    if (place !== 'example' || performance.now() - touched > 20000) return;
    if (begin) Wall.wave(); else if (!$('home').inert) Wall.wink(wanted() && wanted().id);
    tease();
  }, begin ? Math.max(0, 1900 - (performance.now() - touched)) : 2600);
}

$('mosaic').addEventListener('pointerdown', () => { if (place === 'example') { touched = performance.now(); tease(); } });

/* ---------- creating a mosaic ---------- */

const same = (a, b) => a.w === b.w && a.h === b.h && JSON.stringify(a.palette) === JSON.stringify(b.palette);

// Turns pictures into tiles one by one, in front of the user's eyes: hollow tiles get their colours.
// list: functions that return a promise of a record for the open mosaic.
async function build(list) {
  const result = { double: 0, bad: 0, unsaved: 0 }, expect = own.length + list.length;
  $('toast').hidden = true; // with an "Undo" that would no longer fit
  busy = true;
  place = 'mosaic';
  document.body.classList.add('busy');
  $('status').textContent = 'Making tiles';
  render({ expect });
  Wall.fly(false);
  for (let i = 0; i < list.length; i++) {
    $('status').textContent = `Making tiles: ${i + 1} of ${list.length}`;
    try {
      const rec = await list[i]();
      if (own.some((p) => same(p, rec))) { result.double++; continue; }
      const { photo, saved: stays } = await Library.put(rec);
      if (!stays) result.unsaved++;
      photo.mem.small = await Library.loadImage(photo.thumb);
      keep([...photos, photo]);
      render({ fresh: photo.id, expect });
    } catch (e) { console.warn('photo skipped', e); result.bad++; }
  }
  busy = false;
  document.body.classList.remove('busy');
  if (own.length) remember('mm.current', current);
  render();
  if (own.length && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return result;
}

async function create(files) {
  const pictures = files.filter(Library.isPicture), chosen = pictures.slice(0, Library.MAX - own.length), before = own.length;
  if (busy) return;
  sheet('');
  if (!chosen.length) { toast('No photos in that selection.'); return; }
  const dated = await Promise.all(chosen.map(async (file, order) => ({ file, order, date: await Library.takenAt(file) })));
  const { double, bad, unsaved } = await build(dated.sort(Library.byDate).map(({ file, date }) => () => Library.fromFile(file, current, date)));
  const left = pictures.length - chosen.length, notes = [];
  if (left) notes.push(`A mosaic holds ${Library.MAX} photos, so ${left} ${left === 1 ? 'was' : 'were'} left out.`);
  if (double) notes.push(`${plural(double, 'photo was', 'photos were')} already in the mosaic.`);
  if (bad) notes.push(`${plural(bad, 'file')} could not be read.`);
  if (unsaved) notes.push('This browser does not keep photos: they are gone when you close the page.');
  if (notes.length) toast(notes.join(' '));
  else if (before < 9 && own.length >= 9) toast('Ready to scan. Print it or show it on another screen.', 'Save picture', savePicture);
}

for (const id of ['files', 'files-more']) {
  $(id).addEventListener('change', (e) => {
    const files = [...e.target.files]; // a copy, because the next line empties the original list
    e.target.value = '';
    if (files.length) create(files);
  });
  // full: show the photos instead, so that some can be removed
  $(id).parentElement.addEventListener('click', (e) => {
    if (own.length < Library.MAX) return;
    e.preventDefault();
    sheet('sheet', true);
    toast(`Your mosaic is full (${Library.MAX} photos). Remove some to add others.`);
  });
}

/* ---------- sheets ---------- */

const sheets = ['shelf', 'sheet', 'about'];
let opener = null;    // the button that opened the sheet
let spread = false;   // are all photos laid out, or do they lie in a pile?

// Shows one sheet, or none. all: with every photo laid out.
function sheet(name, all = false) {
  const open = sheets.find((id) => !$(id).hidden);
  if (!name && !open) return;
  if (!open) opener = document.activeElement;
  if (name) $('toast').hidden = true;
  for (const id of sheets) $(id).hidden = id !== name;
  if (name === 'shelf') fillShelf();
  if (name === 'sheet') { spread = all; fillSheet(); }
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
$('try').addEventListener('click', () => { sheet(''); go('example'); });

// A tiny picture of a mosaic.
function sketch(svg, { tiles, cols, rows }) {
  svg.setAttribute('viewBox', `0 0 ${cols} ${rows}`);
  svg.innerHTML = tiles.map((t) => `<rect x="${t.col + 0.05}" y="${t.row + 0.05}" width="0.9" height="0.9" fill="${t.hex}"/>`).join('');
}

// All mosaics of the user, the newest first.
function fillShelf() {
  $('minis').replaceChildren(...sets().reverse().map((list) => {
    const li = document.createElement('li'), text = document.createElement('span'), when = document.createElement('small');
    li.innerHTML = '<button type="button"><svg aria-hidden="true"></svg></button>';
    sketch(li.querySelector('svg'), arrange(list, Pipeline.gridDims(list.length, settingsOf(list[0].set).cols)[0]));
    text.textContent = plural(list.length, 'photo');
    when.textContent = years(list).slice(2);
    text.append(when);
    li.firstChild.append(text);
    li.firstChild.addEventListener('click', () => { sheet(''); pick(list[0].set); go('mosaic'); });
    return li;
  }));
}

// When things in the sheet move, the second half of a double tap would hit what is there now.
let quiet = 0;
const settle = () => { quiet = performance.now() + 400; };
$('sheet').addEventListener('click', (e) => { if (performance.now() < quiet) { e.preventDefault(); e.stopPropagation(); } }, true);

function fillSheet() {
  const settings = settingsOf(current);
  $('count').textContent = `${own.length} of ${Library.MAX}`;
  $('thumbs').replaceChildren(...own.map((p, i) => {
    const li = document.createElement('li'), img = document.createElement('img'), b = document.createElement('button');
    img.src = p.thumb;
    img.alt = p.caption || (p.date ? 'Photo from ' + p.date.slice(0, 10) : 'Photo');
    b.type = 'button';
    b.innerHTML = '<svg aria-hidden="true"><use href="#i-close"/></svg>';
    b.setAttribute('aria-label', 'Remove: ' + img.alt);
    b.addEventListener('click', () => removePhoto(p));
    li.style.zIndex = own.length - i; // in the pile, the first one lies on top
    li.append(img, b);
    return li;
  }));
  pile();
  for (const input of document.querySelectorAll('fieldset input')) {
    input.checked = input.value === String(settings[input.name]);
    // what it would look like, with a few of the photos
    const svg = input.parentElement.querySelector('svg'), most = input.name === 'color' ? 4 : 8, step = Math.max(1, own.length / (2 * most));
    const few = own.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step)).slice(0, 2 * most);
    if (svg && few.length) sketch(svg, Pipeline.buildTiles(few, { ...settings, arrangement: 'chrono', [input.name]: input.value, cols: Math.min(most, few.length) }));
  }
}

// More than four photos lie in a pile until it is tapped.
function pile() {
  const n = own.length, many = n > 4, piled = many && !spread;
  $('thumbs').classList.toggle('pile', piled);
  $('thumbs').dataset.more = n > 5 ? `+${n - 5}` : '';
  $('all').hidden = !many;
  $('all').setAttribute('aria-expanded', !piled);
  $('all').firstElementChild.textContent = piled ? `Show all ${n}` : 'Show fewer';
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

// Removes photos from the app. The records stay in memory for a moment, for "Undo".
async function remove(list, text, undone) {
  const recs = await Promise.all(list.map((p) => Library.get(p.id).catch(() => null)));
  keep(photos.filter((p) => !list.includes(p)));
  return {
    async finish() {
      await Library.remove(...list.map((p) => p.id)).catch((e) => console.warn('not removed', e));
      toast(text, 'Undo', async () => {
        for (const rec of recs) if (rec) await Library.put(rec);
        keep([...photos, ...list]);
        undone();
      });
    },
  };
}

async function removePhoto(photo) {
  settle();
  const { finish } = await remove([photo], 'Photo removed', () => { pick(photo.set); render(); });
  render();
  if (!own.length) sheet('');
  settle();
  await finish();
}

$('delete').addEventListener('click', async () => {
  const id = current, { finish } = await remove(own, 'Mosaic deleted', () => { pick(id); go('mosaic'); });
  sheet('');
  go('start');
  await finish();
});

for (const input of document.querySelectorAll('fieldset input')) {
  input.addEventListener('change', () => {
    saved[current] = { ...settingsOf(current), [input.name]: input.name === 'cols' ? +input.value : input.value };
    remember('mm.mosaics', saved);
    render();
  });
}
$('all').addEventListener('click', () => lay(!spread));
$('thumbs').addEventListener('click', () => { if ($('thumbs').classList.contains('pile')) lay(true); });

/* ---------- the mosaic as a picture ---------- */

// On a phone through the share menu (save, AirDrop, mail), on a computer as a download.
async function hand(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  if (window.matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) {
      if (e.name === 'AbortError') return;
      // preparing the file took so long that the phone wants another tap
      if (e.name === 'NotAllowedError') { toast('The picture is ready.', 'Save', () => hand(blob, name)); return; }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// Flat colours and black gaps, to print it or to show it on another screen and scan it there.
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

// Scan knows all mosaics of the user and the example. The one on the screen comes first.
function scan() {
  const first = place === 'example' ? demo : own, others = sets().reverse().filter((list) => first === demo || list[0].set !== current);
  const known = [first, ...others, ...(first === demo ? [] : [demo])].filter((list) => list.length >= 9);
  $('toast').hidden = true;
  if (first.length < 9 && (place === 'mosaic' || known[0] === demo)) { toast(`Scan needs at least 9 photos. Add ${9 - own.length} more.`); return; }
  const layouts = known.flatMap((list) => {
    const n = list.length, chosen = list === demo ? 0 : settingsOf(list[0].set).cols;
    // the mosaic in front of the camera may be on another screen, turned the other way
    const columns = new Set([Pipeline.gridDims(n, chosen, isWide())[0], Pipeline.gridDims(n)[0], Pipeline.gridDims(n, 0, true)[0]]);
    return [...columns].map((cols) => arrange(list, cols));
  });
  Scan.open(layouts, Wall.outlines(), preload).catch((e) => toast(e.message));
}
for (const id of ['scan-first', 'scan-open']) $(id).addEventListener('click', scan);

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
  else if (!busy && place !== 'start') go('start');
});

/* ---------- start ---------- */

// Photos from the first version of the app, which kept them in a much smaller storage.
async function moveOldPhotos() {
  const old = recall('mm.photos');
  if (!Array.isArray(old) || !old.length) return;
  pick(Library.FIRST);
  const { bad, unsaved } = await build(old.slice(0, Library.MAX - own.length).map((p) => async () =>
    Library.fromImage(await Library.loadImage(p.src), { set: current, name: p.name || '', date: p.date || '', caption: p.caption || '' })));
  if (!bad && !unsaved) localStorage.removeItem('mm.photos');
}

(async function start() {
  saved = recall('mm.mosaics') || { [Library.FIRST]: recall('mm.settings') };
  sketch(document.querySelector('.laptop svg'), { ...arrange(demo.slice(0, 15), 5), rows: 3 });
  sketch(document.querySelector('.poster svg'), { ...arrange(demo.slice(4), 5), rows: 4 });
  $('finds').append(...DemoSet.ask.map((p) => { const el = document.createElement('i'); el.style.setProperty('--colour', p.palette.kmeans.hex); return el; }));
  try { keep(await Library.all()); } catch (e) { console.warn('stored photos not available', e); }
  pick(latest());
  render();
  const watch = new ResizeObserver(resized);
  for (const id of ['home', 'wall', 'cloud']) watch.observe($(id));
  requestAnimationFrame(() => $('home').classList.remove('waking'));
  const good = await preload(own);
  if (good.length < own.length && !busy) { keep(photos.filter((p) => p.set !== current || good.includes(p))); render(); } // without damaged ones
  await moveOldPhotos();
})();
