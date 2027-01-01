/* The user's photos: read from files, turned into tiles, kept on this device (IndexedDB).
   Nothing is ever uploaded. */
'use strict';
/* global Pipeline */

const Library = (() => {
  const MAX = 40;          // photos in one mosaic
  const FULL = 1600;       // longest side kept for viewing, in pixels
  const THUMB = 320;       // longest side for the camera view and the photo list

  /* ---------- storage ---------- */

  let opening = null;
  function db() {
    opening = opening || new Promise((resolve, reject) => {
      const r = indexedDB.open('memory-mosaic', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      setTimeout(() => reject(new Error('storage does not answer')), 4000);
    });
    return opening;
  }

  async function store(mode, work) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction('photos', mode), r = work(t.objectStore('photos'));
      t.oncomplete = () => resolve(r && r.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  }

  // A stored record holds plain bytes; in memory a photo has addresses the page can show. `mem` is for
  // pictures made from it; a tile is a copy of its photo, but shares this object.
  function wake(rec) {
    const url = (bytes) => URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    const { full, thumb, ...rest } = rec;
    return { ...rest, full: url(full), thumb: url(thumb), mem: {} };
  }

  const all = async () => (await store('readonly', (s) => s.getAll())).map(wake).sort(byDate);

  // Saves a record and returns the photo. `saved` is false if the device refused to keep it.
  async function put(rec) {
    let saved = true;
    try { await store('readwrite', (s) => s.put(rec)); } catch (e) { console.warn('photo not saved', e); saved = false; }
    return { photo: wake(rec), saved };
  }

  const get = (id) => store('readonly', (s) => s.get(id));
  const remove = (...ids) => store('readwrite', (s) => { for (const id of ids) s.delete(id); }); // all or none
  const clear = () => store('readwrite', (s) => s.clear());

  // Oldest first; photos without a date follow in the order they were added.
  function byDate(a, b) {
    if (a.date && b.date && a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (!a.date !== !b.date) return a.date ? -1 : 1;
    return a.order - b.order;
  }

  /* ---------- reading photos ---------- */

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('not a readable picture'));
      img.src = src;
    });
  }

  function scaled(img, longest) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = Math.min(1, longest / Math.max(iw, ih));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(iw * k)); c.height = Math.max(1, Math.round(ih * k));
    const g = c.getContext('2d', { willReadFrequently: longest <= THUMB });
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  const bytes = (canvas, quality) => new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b.arrayBuffer()) : reject(new Error('could not convert picture'))), 'image/jpeg', quality));

  function palette(canvas) {
    const c = scaled(canvas, 160), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, px = [];
    for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
    return Pipeline.extractPalette(px);
  }

  let serial = 0;
  async function fromImage(img, { name = '', date = '', caption = '' }) {
    const full = scaled(img, FULL), thumb = scaled(full, THUMB), order = Date.now() * 1000 + (serial++ % 1000);
    const rec = {
      id: 'p' + order, order, name, date, caption, w: full.width, h: full.height,
      palette: palette(thumb), full: await bytes(full, 0.84), thumb: await bytes(thumb, 0.8),
    };
    full.width = thumb.width = 0; // phones run out of picture memory otherwise
    return rec;
  }

  async function fromFile(file, date) {
    const url = URL.createObjectURL(file);
    let img = null;
    try {
      img = await loadImage(url);
      return await fromImage(img, { name: file.name, date });
    } finally {
      if (img) img.src = ''; // frees the memory of a full-size photo at once
      URL.revokeObjectURL(url);
    }
  }

  const isPicture = (f) => f.type.startsWith('image/') || /\.(jpe?g|png|heic|heif|webp|avif)$/i.test(f.name);

  // When the photo was taken ("2024-05-19T14:03:22"), from the camera data at the start of a JPEG or
  // HEIC file. '' if unknown.
  async function takenAt(file) {
    try {
      const v = new DataView(await file.slice(0, 262144).arrayBuffer());
      let base = 0;
      while (v.getUint32(base) !== 0x45786966 || v.getUint16(base + 4)) base++; // "Exif", 0, 0
      base += 6;
      const little = v.getUint16(base) === 0x4949, u16 = (p) => v.getUint16(base + p, little), u32 = (p) => v.getUint32(base + p, little);
      const find = (dir, tag) => {
        for (let i = 0, n = u16(dir); i < n; i++) if (u16(dir + 2 + i * 12) === tag) return u32(dir + 2 + i * 12 + 8);
        return 0;
      };
      const more = find(u32(4), 0x8769), at = more && find(more, 0x9003); // "date taken"
      let s = '';
      for (let i = 0; at && i < 19; i++) s += String.fromCharCode(v.getUint8(base + at + i));
      const m = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)$/.exec(s);
      return m && +m[1] > 1900 ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}` : '';
    } catch (e) { return ''; } // read past the end: no camera data in this file
  }

  /* ---------- moving to another device ---------- */

  const toDataUrl = (buf) => new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(new Blob([buf], { type: 'image/jpeg' }));
  });

  // One JSON file with everything in it. Written piece by piece: 40 photos are a lot of text.
  async function pack(ids, settings) {
    const parts = [`{"app":"memory-mosaic","version":2,"settings":${JSON.stringify(settings)},"photos":[`];
    for (let i = 0; i < ids.length; i++) {
      const { name, date, caption, full } = await get(ids[i]);
      parts.push((i ? ',' : '') + JSON.stringify({ name, date, caption, src: await toDataUrl(full) }));
    }
    return new Blob([...parts, ']}'], { type: 'application/json' });
  }

  return { MAX, all, put, get, remove, clear, byDate, fromImage, fromFile, loadImage, isPicture, takenAt, pack };
})();
