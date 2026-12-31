/* The photo view. A tile breaks into small pieces that fly out, turn over and form the photo. The
   photo is always shown whole, on a background in the colour of its tile. */
'use strict';

const Viewer = (() => {
  const $ = (id) => document.getElementById(id);
  const root = $('viewer'), ambient = $('ambient'), canvas = $('shards'), ctx = canvas.getContext('2d');
  const stage = $('stage'), img = $('photo'), caption = $('caption'), hint = $('v-hint');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const TIME = 1050; // of the flight, in ms

  let now = null; // what is open: { photo, options, raf, before }

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  const clamp = (t) => Math.max(0, Math.min(1, t));

  // Where the whole photo fits on the screen.
  function place(photo) {
    const s = stage.getBoundingClientRect(), ratio = photo.w / photo.h;
    const w = Math.min(s.width, s.height * ratio), h = w / ratio;
    return { x: s.left + (s.width - w) / 2, y: s.top + (s.height - h) / 2, w, h };
  }

  function arrange() {
    if (!now) return;
    const r = place(now.photo);
    Object.assign(img.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  }

  // Four corners on the screen (a tile) -> centre and size.
  function spot(quad) {
    const xs = quad.map((p) => p[0]), ys = quad.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, s: Math.max(8, Math.min(x1 - x0, y1 - y0)) };
  }

  const longDate = (d) => {
    const t = d ? new Date(d.slice(0, 10) + 'T12:00:00') : null;
    return t && !isNaN(t) ? t.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  };

  // The pieces: each knows its part of the photo, where it starts (inside the quad) and where it lands.
  function cut(photo, small, quad, to) {
    const ratio = photo.w / photo.h, nx = Math.max(7, Math.round(ratio >= 1 ? 15 : 15 * ratio)), ny = Math.max(6, Math.round(nx / ratio));
    const mini = document.createElement('canvas');
    mini.width = nx; mini.height = ny;
    const g = mini.getContext('2d', { willReadFrequently: true });
    g.drawImage(small, 0, 0, nx, ny);
    const px = g.getImageData(0, 0, nx, ny).data, bits = [], [a, b, c, d] = quad;
    const w0 = Math.hypot(b[0] - a[0], b[1] - a[1]) / nx, h0 = Math.hypot(d[0] - a[0], d[1] - a[1]) / ny, tilt = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const start = (u, v, i) => (a[i] * (1 - u) + b[i] * u) * (1 - v) + (d[i] * (1 - u) + c[i] * u) * v;
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const u = (x + 0.5) / nx, v = (y + 0.5) / ny, i = (y * nx + x) * 4, far = Math.hypot(u - 0.5, v - 0.5) / 0.71;
        bits.push({
          x0: start(u, v, 0), y0: start(u, v, 1), w0, h0, tilt,
          x1: to.x + u * to.w, y1: to.y + v * to.h, w1: to.w / nx, h1: to.h / ny,
          sx: x * small.width / nx, sy: y * small.height / ny, sw: small.width / nx, sh: small.height / ny,
          rgb: [px[i], px[i + 1], px[i + 2]],
          wait: 0.3 * (0.75 * (1 - far) + 0.25 * Math.random()), turn: (Math.random() - 0.5) * 1.6, bow: (Math.random() - 0.5) * 0.5,
        });
      }
    }
    return bits.sort((p, q) => q.wait - p.wait); // late ones underneath
  }

  // t runs from 0 to 1. The front of a piece is plain colour, its back the photo; if the photo was
  // already showing in the tile (whole), both sides are.
  function draw(bits, photo, whole, t) {
    const { small, rgb } = photo, tint = clamp(t * 5);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const b of bits) {
      const k = ease(clamp((t - b.wait) / 0.7)), dx = b.x1 - b.x0, dy = b.y1 - b.y0, arc = Math.sin(Math.PI * k) * b.bow;
      const w = b.w0 + (b.w1 - b.w0) * k + 0.6, h = b.h0 + (b.h1 - b.h0) * k + 0.6, flip = Math.cos(Math.PI * k);
      ctx.save();
      ctx.translate(b.x0 + dx * k - dy * arc, b.y0 + dy * k + dx * arc);
      ctx.rotate(b.tilt * (1 - k) + b.turn * Math.sin(Math.PI * k));
      ctx.scale(Math.max(0.04, Math.abs(flip)), 1);
      if (whole || flip < 0) {
        ctx.drawImage(small, b.sx, b.sy, b.sw, b.sh, -w / 2, -h / 2, w, h);
      } else {
        ctx.fillStyle = `rgb(${b.rgb.map((c, i) => Math.round(rgb[i] + (c - rgb[i]) * tint))})`;
        ctx.fillRect(-w / 2, -h / 2, w, h);
      }
      ctx.restore();
    }
  }

  // photo: a tile { full, small, w, h, date, caption, rgb }; quad: where it is on the screen now.
  // options: { hint, whole: the quad already shows the photo, home: () => quad to return to, onClose }
  function open(photo, quad, options = {}) {
    if (now) finish();
    const me = now = { photo, options, raf: 0, before: document.activeElement };
    root.hidden = false;
    root.classList.remove('shown');
    const [r, g, b] = photo.rgb, tone = (k) => `rgb(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)})`;
    ambient.style.background = `radial-gradient(130% 80% at 50% 42%, ${tone(0.5)}, ${tone(0.24)} 55%, ${tone(0.12)})`;
    $('v-date').textContent = longDate(photo.date);
    $('v-text').textContent = photo.caption || '';
    caption.hidden = !photo.date && !photo.caption;
    hint.textContent = options.hint || '';
    img.alt = photo.caption || (photo.date ? 'Photo from ' + longDate(photo.date) : 'Photo');
    img.src = photo.full;
    const ready = img.decode().catch(() => {});
    arrange();
    $('v-close').focus({ preventScroll: true });
    requestAnimationFrame(() => root.classList.add('on'));

    const show = () => ready.then(() => {
      if (now !== me) return;
      root.classList.add('shown');
      setTimeout(() => { if (now === me) canvas.hidden = true; }, 400); // the photo itself has taken over
    });
    if (calm.matches || !photo.small) { canvas.hidden = true; show(); return; }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.hidden = false;
    canvas.width = Math.round(window.innerWidth * dpr); canvas.height = Math.round(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bits = cut(photo, photo.small, quad, place(photo));
    draw(bits, photo, options.whole, 0); // at once, or the photo would be gone for a moment
    let start = 0;
    const step = (time) => {
      if (now !== me) return;
      start = start || time;
      const t = Math.min(1, (time - start) / TIME);
      draw(bits, photo, options.whole, t);
      if (t < 1) me.raf = requestAnimationFrame(step); else show();
    };
    me.raf = requestAnimationFrame(step);
  }

  // Puts everything away at once.
  function finish() {
    const was = now;
    if (!was) return;
    now = null;
    cancelAnimationFrame(was.raf);
    root.hidden = true;
    root.classList.remove('on', 'shown');
    canvas.width = canvas.height = 0;
    if (was.options.onClose) was.options.onClose();
    setTimeout(() => { if (!now && was.before && was.before.isConnected) was.before.focus({ preventScroll: true }); });
  }

  // Closes the photo; it shrinks back into its tile if the tile is known.
  function close(quad) {
    if (!now || now.closing) return;
    const me = now;
    me.closing = true;
    cancelAnimationFrame(me.raf);
    canvas.hidden = true;
    root.classList.add('shown');
    root.classList.remove('on');
    const r = place(me.photo), to = quad ? spot(quad) : { x: r.x + r.w / 2, y: r.y + r.h / 2, s: Math.min(r.w, r.h) * 0.8 };
    const move = `translate(${to.x - r.x - r.w / 2}px, ${to.y - r.y - r.h / 2}px) scale(${to.s / Math.min(r.w, r.h)})`;
    const a = img.animate([{ transform: 'none', opacity: 1 }, { transform: move, opacity: 0 }], { duration: calm.matches ? 1 : 380, easing: 'cubic-bezier(.5,0,.3,1)' });
    a.onfinish = a.oncancel = () => { if (now === me) finish(); };
  }

  // Closes towards the place the photo came from, if that is still in view.
  const back = () => close(now && now.options.home ? now.options.home() : null);

  new ResizeObserver(arrange).observe(stage);
  root.addEventListener('click', back);

  return { open, close, back, get isOpen() { return !!now; } };
})();
