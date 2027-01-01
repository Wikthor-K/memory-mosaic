/* The photo view. The tile grows into a sheet of its own colour and the photo develops on it, like a
   print in a darkroom: first the shadows, then every grey, then the colours. Always the whole photo. */
'use strict';
/* global Library */

const Viewer = (() => {
  const $ = (id) => document.getElementById(id);
  const root = $('viewer'), stage = $('stage'), print = $('print'), paper = $('paper'), words = $('caption');
  const picture = $('picture'), early = $('early'), img = $('photo'); // early: a small copy, there at once
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)'), wide = window.matchMedia('(min-aspect-ratio: 23/20)');
  const GROW = 'cubic-bezier(0.3, 0.75, 0.25, 1)';

  let now = null; // what is open: { photo, options, runs, before, closing }

  // The photo as large as the free space allows, the words below it, on a wide screen beside it.
  function arrange() {
    if (!now) return;
    const room = stage.getBoundingClientRect(), css = getComputedStyle(print), px = (name) => parseFloat(css[name]) || 0;
    const ratio = now.photo.w / now.photo.h, gap = px('rowGap'), sides = px('paddingLeft') + px('paddingRight'), ends = px('paddingTop') + px('paddingBottom');
    words.style.marginTop = '';
    const free = { w: room.width - sides - (wide.matches ? words.offsetWidth + gap : 0), h: room.height - ends - (wide.matches ? 0 : words.offsetHeight + gap) };
    const w = Math.max(40, Math.min(free.w, free.h * ratio)), h = w / ratio;
    picture.style.width = w + 'px';
    picture.style.height = h + 'px';
    if (wide.matches) return;
    const used = h + ends + gap + words.offsetHeight; // below a low photo the sheet stays a bit longer, like an instant picture
    words.style.marginTop = Math.max(0, Math.min(0.104 * room.width, 1.097 * room.width - used, room.height - used)) + 'px';
  }

  const longDate = (d) => {
    const t = d ? new Date(d.slice(0, 10) + 'T12:00:00') : null;
    return t && !isNaN(t) ? t.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  };

  // Dark or light words, whichever is easier to read on this colour.
  function ink(rgb) {
    const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#160906' : '#fff7f0';
  }

  // The transform that lays an element on four corners on the screen (of a tile).
  function onto(quad, el) {
    const r = el.getBoundingClientRect(), [a, b, c, d] = quad, half = (i, p, q, s, t) => (p[i] - q[i] + s[i] - t[i]) / 2;
    const ux = half(0, b, a, c, d) / r.width, uy = half(1, b, a, c, d) / r.width, vx = half(0, d, a, c, b) / r.height, vy = half(1, d, a, c, b) / r.height;
    const x = (a[0] + b[0] + c[0] + d[0]) / 4 - (ux * r.width + vx * r.height) / 2 - r.left, y = (a[1] + b[1] + c[1] + d[1]) / 4 - (uy * r.width + vy * r.height) / 2 - r.top;
    return `matrix(${[ux, uy, vx, vy, x, y].map((n) => n.toFixed(5)).join(', ')})`;
  }

  function run(el, frames, delay, duration, easing = 'ease', fill = 'backwards') {
    const a = el.animate(frames, { delay, duration, easing, fill });
    now.runs.push(a);
    return a;
  }

  // photo: a tile { full, w, h, date, caption, nr, of, hex, rgb, mem }; quad: where it is on the screen now.
  // options: { whole: the quad already shows the photo, home: () => quad to return to, onClose, note: a line
  // of text instead of "Photo 3 of 17" }
  function open(photo, quad, options = {}) {
    if (now) finish();
    const me = now = { photo, options, runs: [], before: document.activeElement }, { small } = photo.mem, date = longDate(photo.date), since = performance.now();
    paper.style.background = photo.hex;
    print.style.color = ink(photo.rgb);
    const lines = [date, photo.caption, options.note || (photo.nr && `Photo ${photo.nr} of ${photo.of}`)].filter(Boolean);
    $('v-title').textContent = lines.shift() || '';
    $('v-text').textContent = lines.join('\n');
    early.className = options.whole ? '' : 'grey';
    early.width = small ? small.naturalWidth : 1;
    early.height = small ? small.naturalHeight : 1;
    if (small) early.getContext('2d').drawImage(small, 0, 0);
    img.alt = photo.caption || (date ? 'Photo from ' + date : 'Photo');
    root.classList.add('wait'); // until the photo is ready to be shown
    root.hidden = false;
    arrange();
    $('v-close').focus({ preventScroll: true });
    requestAnimationFrame(() => { if (now === me) root.classList.add('on'); });

    const moves = !calm.matches, colours = options.whole ? 380 : 880; // when the real photo appears
    Library.large(photo).then((address) => {
      me.address = address;
      if (now !== me) { tidy(me); return null; }
      img.src = address;
      return img.decode();
    }).then(() => {
      if (now !== me || me.closing) return;
      root.classList.remove('wait');
      if (moves) run(img, [{ opacity: 0 }, { opacity: 1 }], Math.max(0, colours - (performance.now() - since)), options.whole ? 200 : 560, 'ease-in-out');
    }).catch((e) => console.warn('photo not shown', e));
    if (!moves) return;

    if (options.whole) { // the photo is already visible and glides onto its sheet
      run(paper, [{ transform: onto(quad, paper), opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'none', opacity: 1 }], 0, 560, GROW);
      run(picture, [{ transform: onto(quad, picture) }, { transform: 'none' }], 0, 560, GROW);
      run(words, [{ opacity: 0 }, { opacity: 1 }], 420, 360);
      return;
    }
    run(paper, [{ transform: onto(quad, paper) }, { transform: 'none' }], 0, 430, GROW);
    run(early, [
      { opacity: 0, filter: 'grayscale(1) brightness(4) contrast(1.8)' }, { opacity: 1, offset: 0.25 }, { opacity: 1, filter: 'grayscale(1) brightness(1) contrast(1)' },
    ], 330, 690, 'cubic-bezier(0.25, 0.5, 0.5, 1)');
    run(words, [{ opacity: 0 }, { opacity: 1 }], 960, 440);
  }

  // Frees the memory of a photo that was read from storage.
  const tidy = (was) => { if (was.address && was.address !== was.photo.full) URL.revokeObjectURL(was.address); };

  // Puts everything away at once.
  function finish() {
    const was = now;
    if (!was) return;
    now = null;
    clearTimeout(was.timer);
    for (const a of was.runs) a.cancel();
    root.hidden = true;
    root.classList.remove('on', 'wait');
    early.width = early.height = 0;
    img.removeAttribute('src');
    tidy(was);
    if (was.options.onClose) was.options.onClose();
    setTimeout(() => { if (!now && was.before && was.before.isConnected) was.before.focus({ preventScroll: true }); });
  }

  // The photo sinks into the sheet, and the sheet shrinks into its tile. Also while it is still
  // developing. If nobody knows where the tile is, everything fades.
  function close(quad) {
    if (!now || now.closing) return;
    const me = now, gone = calm.matches ? 1 : 190, look = (el) => getComputedStyle(el);
    me.closing = true;
    const at = { paper: look(paper).transform, seen: [early, img, words].map((el) => [el, look(el).opacity]) };
    for (const a of me.runs) a.pause();
    root.classList.remove('on');
    for (const [el, opacity] of at.seen) run(el, [{ opacity }, { opacity: 0 }], 0, gone, 'ease', 'both');
    let last = null;
    if (quad && !calm.matches) {
      const flat = paper.animate([{ transform: 'none' }, { transform: 'none' }], { duration: 1, fill: 'both' }), to = onto(quad, paper); // measure it unmoved
      flat.cancel();
      last = run(paper, [{ transform: at.paper }, { transform: to }], 50, 370, 'cubic-bezier(0.45, 0, 0.2, 1)', 'both');
    } else last = run(paper, [{ opacity: look(paper).opacity }, { opacity: 0 }], 0, calm.matches ? 1 : 260, 'ease', 'both');
    const done = () => { if (now === me) finish(); };
    last.onfinish = done;
    me.timer = setTimeout(done, 700); // in case the browser sends no signal
  }

  // Closes towards the place the photo came from, if that is still in view.
  const back = () => close(now && now.options.home ? now.options.home() : null);

  new ResizeObserver(arrange).observe(stage);
  root.addEventListener('click', back);

  return { open, close, back, get isOpen() { return !!now; } };
})();
