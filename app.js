'use strict';
/* global Pipeline */

const $ = (s) => document.querySelector(s);

const mosaicEl = $('#mosaic');
const panel = $('#panel');
const datasetSel = $('#dataset');
const fileInput = $('#files');
const colsInput = $('#cols');
const scanUi = $('#scan-ui');
const video = $('#cam');
const guide = $('#guide');
const viewer = $('#viewer');
const canvas = $('#view-canvas');
const ctx = canvas.getContext('2d');
const viewerInfo = $('#viewer-info');

const LS_SETTINGS = 'mm.settings';
const LS_PHOTOS = 'mm.photos';

const state = {
  photos: [],        // [{id, name, date, caption, src, palette}]
  tiles: [],
  byPos: new Map(),
  cols: 0,
  rows: 0,
  settings: { dataset: 'demo', color: 'kmeans', arrangement: 'chrono', cols: 0 },
  imgCache: new Map(),
};

let stream = null;
let raf = null;
let current = null;

/* ---------- persistence ---------- */

function saveSettings() {
  try { localStorage.setItem(LS_SETTINGS, JSON.stringify(state.settings)); } catch (e) { console.warn('settings not saved', e); }
}

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_SETTINGS) || 'null');
    if (s) state.settings = Object.assign(state.settings, s);
  } catch (e) { /* ignore */ }
}

function savePhotos() {
  try { localStorage.setItem(LS_PHOTOS, JSON.stringify(state.photos)); }
  catch (e) { alert('Could not save photos locally (storage full?). Try fewer/smaller photos.'); }
}

function loadSavedPhotos() {
  try {
    const p = JSON.parse(localStorage.getItem(LS_PHOTOS) || 'null');
    return Array.isArray(p) && p.length ? p : null;
  } catch (e) { return null; }
}

/* ---------- datasets ---------- */

// Demo set is generated procedurally in the browser (demo.js) — no binary assets needed.
function loadDemoPhotos() {
  return DemoSet.generate(Pipeline);
}

/* ---------- image helpers ---------- */

function readAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function pixelsFromImage(img, maxDim) {
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const c2 = c.getContext('2d', { willReadFrequently: true });
  c2.drawImage(img, 0, 0, w, h);
  const d = c2.getImageData(0, 0, w, h).data;
  const px = [];
  for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
  return px;
}

function resizeToDataUrl(img, maxDim, quality) {
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}

async function filesToPhotos(files) {
  const photos = [];
  let i = 0;
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue;
    i += 1;
    const raw = await readAsDataURL(f);
    const img = await loadImage(raw);
    const palette = Pipeline.extractPalette(pixelsFromImage(img, 160));
    photos.push({
      id: String(i).padStart(2, '0'),
      name: f.name,
      date: '',
      caption: '',
      src: resizeToDataUrl(img, 800, 0.78),
      palette,
    });
  }
  return photos;
}

/* ---------- rendering ---------- */

function render() {
  const { tiles, cols, rows } = Pipeline.buildTiles(state.photos, state.settings);
  state.tiles = tiles;
  state.cols = cols;
  state.rows = rows;
  state.byPos = new Map(tiles.map((t) => [t.row + ',' + t.col, t]));

  $('.sub').textContent =
    `${tiles.length} memories in colour \u2014 tap a tile to reveal it`;

  mosaicEl.innerHTML = '';
  mosaicEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  for (const t of tiles) {
    const b = document.createElement('button');
    b.className = 'tile';
    b.type = 'button';
    b.style.background = t.hex;
    b.setAttribute('aria-label', `tile ${t.id}${t.caption ? ', ' + t.caption : ''}`);
    b.addEventListener('click', () => openTile(t));
    mosaicEl.appendChild(b);
  }
  layoutMosaic();
}

// Explicit square tiles + fit the whole mosaic into the viewport (works on any browser,
// no reliance on aspect-ratio).
function layoutMosaic() {
  const cols = state.cols, rows = state.rows;
  if (!cols || !rows || !mosaicEl.children.length) return;
  const headerH = document.querySelector('header').offsetHeight || 0;
  const availW = window.innerWidth * 0.96;
  const availH = window.innerHeight - headerH - 24;
  const w = Math.max(120, Math.min(620, availW, availH * (cols / rows)));
  mosaicEl.style.width = w + 'px';
  const gap = 3, pad = 3;
  const tilePx = (w - pad * 2 - gap * (cols - 1)) / cols;
  for (const el of mosaicEl.children) el.style.height = tilePx + 'px';
}

function applySettingsToUI() {
  datasetSel.value = state.settings.dataset;
  colsInput.value = state.settings.cols;
  document.querySelector(`input[name="color"][value="${state.settings.color}"]`).checked = true;
  document.querySelector(`input[name="arr"][value="${state.settings.arrangement}"]`).checked = true;
}

function readSettingsFromUI() {
  state.settings.dataset = datasetSel.value;
  state.settings.cols = parseInt(colsInput.value, 10) || 0;
  state.settings.color = document.querySelector('input[name="color"]:checked').value;
  state.settings.arrangement = document.querySelector('input[name="arr"]:checked').value;
}

async function useDataset(name) {
  state.settings.dataset = name;
  if (name === 'mine') {
    const saved = loadSavedPhotos();
    if (saved) state.photos = saved;
    else { fileInput.click(); return; }
  } else {
    state.photos = await loadDemoPhotos();
  }
  saveSettings();
  applySettingsToUI();
  render();
}

/* ---------- viewer: colour -> photo transition ---------- */

function getImg(tile) {
  let img = state.imgCache.get(tile.id);
  if (!img) {
    img = new Image();
    img.src = tile.src;
    state.imgCache.set(tile.id, img);
  }
  return img;
}

function sizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = Math.max(1, Math.round(W * dpr));
  canvas.height = Math.max(1, Math.round(H * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [W, H];
}

function drawFrame(tile, img, e, W, H) {
  ctx.fillStyle = tile.hex;
  ctx.fillRect(0, 0, W, H);
  if (e <= 0 || !img.width) return;

  let dw = W;
  let dh = (W * img.height) / img.width;
  if (dh < H) {
    dh = H;
    dw = (H * img.width) / img.height;
  }
  const cell = Math.max(1, Math.round(30 * (1 - e) + 1));
  const ow = Math.max(1, Math.ceil(dw / cell));
  const oh = Math.max(1, Math.ceil(dh / cell));

  const off = drawFrame._off || (drawFrame._off = document.createElement('canvas'));
  off.width = ow;
  off.height = oh;
  const offCtx = off.getContext('2d');
  offCtx.imageSmoothingEnabled = false;
  offCtx.clearRect(0, 0, ow, oh);
  offCtx.drawImage(img, 0, 0, ow, oh);

  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = Math.min(1, e * 1.5);
  ctx.drawImage(off, (W - dw) / 2, (H - dh) / 2, dw, dh);
  ctx.globalAlpha = 1;
}

const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

async function openTile(tile) {
  const img = getImg(tile);
  viewer.style.background = tile.hex;
  viewer.hidden = false;
  document.body.classList.add('locked');
  $('#v-date').textContent = tile.date || tile.name || '';
  $('#v-caption').textContent = tile.caption || '';
  viewerInfo.classList.remove('show');

  // make sure the photo is decoded before animating, so the reveal never ends on a blank colour
  try { await img.decode(); } catch (e) { /* proceed; redraw on load below */ }
  if (!img.complete && img.naturalWidth) {
    img.addEventListener('load', () => {
      if (current && current.tile === tile && current.done) {
        const [W, H] = sizeCanvas();
        drawFrame(tile, img, 1, W, H);
      }
    }, { once: true });
  }

  if (raf) cancelAnimationFrame(raf);
  const DUR = 1700;
  current = { tile, img, t0: performance.now(), done: false };

  const step = (now) => {
    const [W, H] = sizeCanvas();
    const t = Math.min(1, (now - current.t0) / DUR);
    if (t < 0.18) {
      ctx.fillStyle = tile.hex;
      ctx.fillRect(0, 0, W, H);
    } else {
      drawFrame(tile, img, (t - 0.18) / 0.82, W, H);
    }
    if (t >= 1) {
      current.done = true;
      drawFrame(tile, img, 1, W, H);
      viewerInfo.classList.add('show');
      raf = null;
      return;
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

function closeViewer() {
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  current = null;
  viewer.hidden = true;
  document.body.classList.remove('locked');
}

$('#v-close').addEventListener('click', closeViewer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!viewer.hidden) closeViewer();
    else if (!scanUi.hidden) setMode('browse');
  }
});

window.addEventListener('resize', () => {
  layoutMosaic();
  if (!viewer.hidden && current) {
    const [W, H] = sizeCanvas();
    const done = current.done;
    const t = done ? 1 : Math.min(1, (performance.now() - current.t0) / 1700);
    const e = done ? 1 : easeInOutCubic(t);
    drawFrame(current.tile, current.img, done ? 1 : Math.max(0, (e - 0.18) / 0.82), W, H);
  }
  if (!scanUi.hidden) layoutGuide();
});

/* ---------- modes: browse / scan / panel ---------- */

function setMode(mode) {
  const browsing = mode === 'browse';
  const scanning = mode === 'scan';
  $('#btn-browse').classList.toggle('active', browsing);
  $('#btn-scan').classList.toggle('active', scanning);
  $('#btn-panel').classList.toggle('active', mode === 'panel');
  panel.hidden = mode !== 'panel';
  mosaicEl.style.display = browsing || mode === 'panel' ? '' : 'none';
  if (browsing || mode === 'panel') exitScan();
  else enterScan();
}

async function enterScan() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setMode('browse');
    alert(window.isSecureContext
      ? 'Camera not available in this browser. Browse mode still works.'
      : 'The camera only works over a secure https:// link. Browse mode still works here.');
    return;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
  } catch (err) {
    setMode('browse');
    alert(err.name === 'NotAllowedError'
      ? 'Camera permission denied. Allow the camera for this site, or use Browse mode.'
      : 'Could not start the camera. Browse mode still works.');
    return;
  }
  video.srcObject = stream;
  layoutGuide();
  scanUi.hidden = false;
}

function exitScan() {
  if (stream) {
    for (const t of stream.getTracks()) t.stop();
    stream = null;
  }
  video.srcObject = null;
  scanUi.hidden = true;
}

function layoutGuide() {
  const ratio = state.cols / state.rows;
  const w = Math.min(window.innerWidth * 0.92, window.innerHeight * 0.72 * ratio);
  guide.style.width = w + 'px';
  guide.style.height = w / ratio + 'px';
}

scanUi.addEventListener('click', (e) => {
  const r = guide.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return;
  const col = Math.min(state.cols - 1, Math.floor(x * state.cols));
  const row = Math.min(state.rows - 1, Math.floor(y * state.rows));
  const tile = state.byPos.get(row + ',' + col);
  if (tile) openTile(tile);
});

/* ---------- panel wiring ---------- */

$('#btn-browse').addEventListener('click', () => setMode('browse'));
$('#btn-scan').addEventListener('click', () => setMode('scan'));
$('#btn-panel').addEventListener('click', () => setMode(panel.hidden ? 'panel' : 'browse'));
$('#scan-close').addEventListener('click', (e) => { e.stopPropagation(); setMode('browse'); });

datasetSel.addEventListener('change', () => useDataset(datasetSel.value));

for (const name of ['color', 'arr']) {
  document.querySelectorAll(`input[name="${name}"]`).forEach((el) =>
    el.addEventListener('change', () => { readSettingsFromUI(); saveSettings(); render(); })
  );
}
colsInput.addEventListener('change', () => { readSettingsFromUI(); saveSettings(); render(); });

fileInput.addEventListener('change', async () => {
  if (!fileInput.files.length) return;
  const photos = await filesToPhotos(fileInput.files);
  fileInput.value = '';
  if (!photos.length) { alert('No image files found.'); return; }
  state.photos = photos;
  state.settings.dataset = 'mine';
  savePhotos();
  saveSettings();
  applySettingsToUI();
  render();
  setMode('browse');
});

$('#export').addEventListener('click', () => {
  const payload = JSON.stringify({ app: 'memory-mosaic', version: 1, settings: state.settings, photos: state.photos });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  a.download = 'memory-mosaic-dataset.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

$('#import').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data.photos || !Array.isArray(data.photos)) throw new Error('bad file');
    state.photos = data.photos;
    if (data.settings) state.settings = Object.assign(state.settings, data.settings, { dataset: 'mine' });
    savePhotos();
    saveSettings();
    applySettingsToUI();
    render();
    setMode('browse');
  } catch (err) {
    alert('Could not import that file.');
  }
});

/* ---------- boot ---------- */

(async function init() {
  loadSettings();
  applySettingsToUI();
  if (state.settings.dataset === 'mine' && loadSavedPhotos()) {
    state.photos = loadSavedPhotos();
  } else {
    state.settings.dataset = 'demo';
    state.photos = await loadDemoPhotos();
  }
  render();
})();
