/* The camera view. It finds the mosaic by itself: the tiles rise from the main screen and float over the
   picture until the mosaic is recognised, then fly onto it and vanish. From then on, moving closer to a tile lets its photo
   grow out of it, and moving back returns to the mosaic. */
'use strict';
/* global Vision, Viewer */

const Scan = (() => {
  const $ = (id) => document.getElementById(id);
  const root = $('scan'), video = $('cam'), overlay = $('overlay'), ctx = overlay.getContext('2d'), hint = $('s-hint');
  const eye = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  const PIXELS = 85000;   // size of the picture that is analysed
  const RISE = 900;       // ms a tile needs from the main screen into the air
  const FLY = 700;        // ms a floating tile needs to reach its place
  const FADE = 650;       // ms until it has vanished there
  const HOLD = 300;       // ms to rest on a tile before its photo opens

  let run = null;         // the current session, null while the camera view is closed

  const clamp = (t) => Math.max(0, Math.min(1, t));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

  /* ---------- camera ---------- */

  // A tile that floats over the camera picture. from: where it is on the main screen now.
  const newPiece = (tile, from = null) => ({
    tile, from, row: tile.row, col: tile.col, t: 0, wait: Math.random() * 380, grow: 0, quad: null, frame: null,
    ox: Math.random() - 0.5, oy: Math.random() - 0.5, size: 0.34 + 0.28 * Math.random(),
    a: Math.random() * 7, b: Math.random() * 7, pace: 0.5 + 0.5 * Math.random(),
  });

  // layouts: every mosaic the app knows, as { cols, rows, tiles }, each with several numbers of columns:
  // another screen may show it upright or wide. The first one is what this screen shows. from: where its
  // tiles are on the main screen now, as a map from id to four corners. prepare: gets the tiles of another
  // mosaic when that one is recognised, to load their small pictures.
  async function open(layouts, from = new Map(), prepare = () => {}) {
    if (run) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(window.isSecureContext ? 'This browser cannot use the camera.' : 'The camera only works on the https:// address of this page.');
    }
    const grids = layouts.map(({ cols, rows, tiles }) => {
      const colors = new Array(cols * rows).fill(null);
      for (const t of tiles) colors[t.row * cols + t.col] = t.rgb;
      return { cols, rows, tiles, colors };
    });
    const me = run = {
      first: grids[0], grid: grids[0], finder: new Vision.Finder(...grids), prepare,
      pieces: grids[0].tiles.map((tile) => newPiece(tile, from.get(tile.id))),
      zoom: 1, pull: 1, begun: performance.now(), live: 0, last: performance.now(), looked: 0, cost: 8, fresh: false, seen: -1e9, since: performance.now(), strange: 0, others: 0,
      target: null, rest: null, hold: 0, photo: null, leaving: 0, blocked: null, text: '',
    };
    root.hidden = false;
    $('s-close').focus({ preventScroll: true });
    resize();
    tell('Starting the camera');
    requestAnimationFrame(frame);
    try { await start(); } catch (e) {
      if (run === me) close();
      throw new Error(reason(e));
    }
  }

  async function start() {
    const me = run;
    let stream = null;
    me.asking = true; // the phone may be showing its permission question for a while
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
    } finally { me.asking = false; }
    if (run !== me || document.hidden) { halt(stream); return; } // closed in the meantime
    me.stream = stream;
    me.since = performance.now();
    video.srcObject = stream;
    video.play().catch(() => {});
    if (video.requestVideoFrameCallback) {
      const next = () => { if (me.stream === stream) { me.fresh = true; video.requestVideoFrameCallback(next); } };
      video.requestVideoFrameCallback(next);
    }
    // nobody touches the screen while scanning, so ask the phone not to go to sleep
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { if (run === me && me.stream) me.lock = l; else l.release(); }).catch(() => {});
  }

  const halt = (stream) => { for (const t of stream.getTracks()) t.stop(); };

  function stop() {
    if (run.stream) halt(run.stream);
    if (run.lock) run.lock.release().catch(() => {});
    run.stream = run.lock = null;
    run.live = 0;
    video.classList.remove('live');
    video.srcObject = null;
  }

  function close() {
    if (!run) return;
    stop();
    run = null;
    root.hidden = true;
    overlay.width = overlay.height = 0;
  }

  function reason(e) {
    if (e.name === 'NotAllowedError') return 'The camera was not allowed. Open this page again, tap Scan and choose Allow.';
    if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return 'No camera found on this device.';
    return 'The camera did not start. Close other apps that use it and try again.';
  }

  // The camera rests while another app is in front.
  document.addEventListener('visibilitychange', () => {
    const me = run;
    if (!me) return;
    if (document.hidden) { stop(); me.finder.reset(); } else if (!me.stream && !me.asking) start().catch((e) => { if (run === me) tell(reason(e)); });
  });

  /* ---------- looking ---------- */

  function resize() {
    if (!run || (run.W === root.clientWidth && run.H === root.clientHeight)) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    run.W = root.clientWidth; run.H = root.clientHeight;
    overlay.width = Math.round(run.W * dpr); overlay.height = Math.round(run.H * dpr);
    run.dpr = dpr;
    eye.canvas.width = Math.round(Math.sqrt(PIXELS * run.W / run.H));
    eye.canvas.height = Math.round(PIXELS / eye.canvas.width);
    run.k = run.W / eye.canvas.width; // analysed picture -> screen
    run.finder.reset();
  }

  // How close is close: `near` the photo starts to show, `open` it opens, `back` it closes again.
  // 1 = the whole mosaic just fits the screen. On the way the camera picture is magnified by up to
  // `pull`, which draws the eye into the tile and spares the hand the last centimetres.
  function limits() {
    const { W, H, grid } = run, share = Math.min(W / grid.cols, H / grid.rows) / Math.min(W, H);
    const reach = Math.max(1.3, Math.min(1.4, 0.3 / share)) - 1;
    return { near: 1 + 0.25 * reach, open: 1 + reach, back: 1 + 0.15 * reach, pull: Math.max(1.2, Math.min(2, 0.46 / share / (1 + reach))) };
  }

  const zoom = () => (run.finder.view ? run.finder.zoom(run.finder.view) : 0);

  function look(now) {
    const me = run, { width: w, height: h } = eye.canvas, pause = now - me.looked;
    if (!me.stream || !video.videoWidth || pause < (Viewer.isOpen ? 66 : Math.max(28, Math.min(110, me.cost * 1.5)))) return;
    if (video.requestVideoFrameCallback && !me.fresh && pause < 160) return;
    me.fresh = false;
    me.looked = now;
    if (!me.live) { me.live = now; video.classList.add('live'); } // the first picture: show it
    const k = Math.max(me.W / video.videoWidth, me.H / video.videoHeight) * me.zoom, cw = me.W / k, ch = me.H / k;
    const t = performance.now();
    eye.drawImage(video, (video.videoWidth - cw) / 2, (video.videoHeight - ch) / 2, cw, ch, 0, 0, w, h);
    const locked = me.finder.look(eye.getImageData(0, 0, w, h).data, w, h);
    me.cost += 0.2 * (performance.now() - t - me.cost);
    me.strange = 0.97 * me.strange + (me.finder.other > me.others ? 0.03 : 0);
    me.others = me.finder.other;
    if (locked) {
      if (now - me.seen > 1000) me.since = now;
      me.seen = now;
      if (me.grid !== me.finder.grid) change(me.finder.grid);
    }
  }

  // The mosaic in the camera picture is laid out differently from what was shown so far, or is another one.
  function change(grid) {
    const me = run, place = new Map(grid.tiles.map((tile) => [tile.id, tile]));
    me.grid = grid;
    if (place.has(me.pieces[0].tile.id)) { for (const p of me.pieces) p.tile = place.get(p.tile.id); return; }
    me.first = grid;
    me.target = me.blocked = null;
    me.pieces = grid.tiles.map((tile, i) => (me.pieces[i] ? { ...me.pieces[i], tile, row: tile.row, col: tile.col, grow: 0 } : newPiece(tile)));
    me.prepare(grid.tiles);
  }

  // Magnifies the camera picture as the phone comes closer, and works out where the tiles are on the screen.
  function follow(now, dt, known) {
    const me = run, { near, open: enough, pull } = limits(), locked = me.finder.locked;
    if (locked || !known) {
      const goal = locked && now - me.since > 900 ? 1 + (pull - 1) * clamp((zoom() - near) / (enough - near)) : 1;
      me.pull += (goal - me.pull) * (1 - Math.exp(-dt / 170));
      if (Math.abs(goal - me.pull) < 0.001) me.pull = goal;
    }
    video.style.transform = `scale(${(me.zoom * me.pull).toFixed(4)})`;
    if (locked) for (const p of me.pieces) p.quad = corners(p.tile.col, p.tile.row, p.tile.col + 1, p.tile.row + 1);
  }

  const spot = (u, v) => {
    const { finder, k, pull, W, H } = run, [x, y] = finder.point(u, v);
    return [W / 2 + (x * k - W / 2) * pull, H / 2 + (y * k - H / 2) * pull];
  };
  const corners = (u0, v0, u1, v1) => [spot(u0, v0), spot(u1, v0), spot(u1, v1), spot(u0, v1)];

  function tell(text) {
    if (run.text === text) return;
    run.text = text;
    hint.textContent = text;
  }

  /* ---------- what happens when ---------- */

  function frame(now) {
    const me = run;
    if (!me) return;
    requestAnimationFrame(frame);
    const dt = Math.min(60, now - me.last);
    me.last = now;
    look(now);
    const locked = me.finder.locked, known = locked || now - me.seen < 500; // ignore short interruptions
    follow(now, dt, known);
    if (me.photo) {
      // moving away from the mosaic puts the photo back
      me.leaving = locked && zoom() < me.photo.back ? me.leaving + dt : 0;
      if (me.leaving > 350) Viewer.close(me.photo.home());
      if (now - me.photo.at > 700) ctx.clearRect(0, 0, me.W, me.H); // covered by now: undo the darkening
      return;
    }
    for (const p of me.pieces) p.t = known ? Math.min(p.wait + FLY + FADE, p.t + dt) : Math.max(0, p.t - 1.4 * dt);
    aim(now, dt, locked);
    if (me.photo) return;
    guide(now, known);
    draw(now);
  }

  // Which tile is in the middle, how far has its photo grown, and is it time to open it?
  function aim(now, dt, locked) {
    const me = run, z = zoom(), { near, open: enough } = limits(), arrived = now - me.since > 900;
    const hit = locked && arrived ? me.finder.tileAt(eye.canvas.width / 2, eye.canvas.height / 2) : null;
    let want = null;
    if (hit) {
      const p = me.pieces.find((q) => q.tile.row === hit.row && q.tile.col === hit.col);
      want = p && (p === me.target || hit.depth > 0.07 || !me.target) ? p : me.target;
    }
    me.target = want;
    if (me.blocked && (want !== me.blocked || z < near)) me.blocked = locked ? null : me.blocked;
    for (const p of me.pieces) {
      const goal = p === want ? clamp((z - near) / (enough - near)) : 0;
      p.grow += (goal - p.grow) * (1 - Math.exp(-dt / 110));
      if (p.grow < 0.002) p.grow = 0;
    }
    // only when the phone rests on a tile, not while it passes over one
    const still = hit && me.rest && Math.hypot(hit.u - me.rest.u, hit.v - me.rest.v) < 0.22;
    if (!still) me.rest = hit;
    me.hold = still && want && want !== me.blocked && z >= enough ? me.hold + dt : 0;
    if (me.hold > HOLD) reveal(want);
  }

  function reveal(piece) {
    const me = run, home = () => (run === me && me.finder.locked ? piece.quad : null);
    const whole = piece.grow > 0.5 && !!piece.tile.mem.small, dim = 0.55 * piece.grow;
    me.photo = { piece, home, at: performance.now(), back: Math.min(limits().back, zoom() * 0.7) };
    me.hold = me.leaving = 0;
    tell('');
    ctx.clearRect(0, 0, me.W, me.H); // the photo leaves the camera picture, which stays dark
    ctx.fillStyle = `rgba(0,0,0,${dim})`;
    ctx.fillRect(0, 0, me.W, me.H);
    Viewer.open(piece.tile, whole ? piece.frame : piece.quad, {
      whole, home,
      onClose: () => {
        me.photo = null;
        me.last = performance.now();
        me.blocked = piece; // do not open the same photo again right away
        for (const p of me.pieces) p.grow = 0;
      },
    });
  }

  function guide(now, known) {
    const me = run, waited = now - me.since, z = zoom(), { near } = limits();
    if (!me.stream) return;
    if (known) {
      if (waited < 1500) tell('Found it');
      else if (me.blocked) tell('Move back to choose another tile');
      else if (z < near) tell('Move closer to a tile');
      else tell(me.target ? 'A little closer' : 'Point at a tile');
    } else if (me.strange > 0.5) tell('This mosaic is not in your app');
    else if (now - Math.max(me.seen, me.since) > 10000) tell('Still looking. Step back until the whole mosaic is in view');
    else tell('Point your phone at the whole mosaic');
  }

  /* ---------- drawing ---------- */

  function trace(q) {
    ctx.beginPath();
    ctx.moveTo(q[0][0], q[0][1]);
    for (let i = 1; i < q.length; i++) ctx.lineTo(q[i][0], q[i][1]);
    ctx.closePath();
  }

  // Where a tile floats while the mosaic has not been found: a loose, slowly turning version of it.
  function floating(p, now) {
    const { W, H, first: { cols, rows } } = run, s = Math.min(W * 0.84 / cols, H * 0.56 / rows), t = calm.matches ? 0 : now / 1000 * p.pace;
    const x = W / 2 + (p.col + 0.5 - cols / 2 + 0.8 * p.ox + 0.24 * Math.sin(0.9 * t + p.a)) * s;
    const y = H * 0.45 + (p.row + 0.5 - rows / 2 + 0.8 * p.oy + 0.24 * Math.cos(0.7 * t + p.b)) * s;
    const spin = 0.5 * Math.sin(0.5 * t + p.b), turn = Math.sin(0.8 * t + p.a), r = s * p.size / 2, c = Math.cos(spin) * r, n = Math.sin(spin) * r, flat = 0.55 + 0.45 * Math.abs(turn);
    return { x, y, shine: Math.max(0, turn) ** 3, quad: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + a * flat * c - b * n, y + a * flat * n + b * c]) };
  }

  function draw(now) {
    const { W, H, dpr, pieces } = run;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (pieces.some((p) => p.t < p.wait + FLY + FADE)) drawCloud(now);
    else if (!calm.matches) drawGlint(now);

    const most = Math.max(...pieces.map((p) => p.grow));
    if (!most || !run.finder.view) return;
    ctx.fillStyle = `rgba(0,0,0,${0.55 * most})`;
    ctx.fillRect(0, 0, W, H);
    for (const p of pieces.filter((q) => q.grow).sort((a, b) => a.grow - b.grow)) drawPhoto(p);
  }

  // The same, but shortly after the start: on the way there from the main screen. up: 0 to 1
  function rising(p, now) {
    const to = floating(p, now), up = p.from && !calm.matches ? ease(clamp((now - run.begun - 0.5 * p.wait) / RISE)) : 1;
    if (up === 1) return { ...to, up };
    const quad = to.quad.map(([x, y], i) => [mix(p.from[i][0], x, up), mix(p.from[i][1], y, up)]);
    return { quad, x: (quad[0][0] + quad[2][0]) / 2, y: (quad[0][1] + quad[2][1]) / 2, shine: to.shine * up, up };
  }

  // The tiles, floating or on their way to the mosaic.
  function drawCloud(now) {
    const { W, H, pieces, live, first: { cols } } = run;
    const at = pieces.map((p) => rising(p, now)), go = pieces.map((p) => ease(clamp((p.t - p.wait) / FLY)));
    const free = 1 - go.reduce((s, f) => s + f, 0) / go.length;
    ctx.fillStyle = `rgba(20,7,5,${0.5 * free * (live ? clamp((now - live) / 800) : 0)})`; // the camera picture a little darker
    ctx.fillRect(0, 0, W, H);
    const place = new Map(pieces.map((p, i) => [p.row * cols + p.col, i]));
    ctx.lineWidth = 1;
    pieces.forEach((p, i) => {
      for (const j of [p.col + 1 < cols ? place.get(p.row * cols + p.col + 1) : undefined, place.get((p.row + 1) * cols + p.col)]) {
        if (j === undefined) continue;
        const light = 0.28 * (1 - Math.max(go[i], go[j])) * Math.min(at[i].up, at[j].up);
        if (light < 0.01) continue;
        ctx.strokeStyle = `rgba(255,255,255,${light})`;
        ctx.beginPath(); ctx.moveTo(at[i].x, at[i].y); ctx.lineTo(at[j].x, at[j].y); ctx.stroke();
      }
    });
    pieces.forEach((p, i) => {
      const f = go[i], landed = p.t - p.wait - FLY, seen = landed <= 0 ? 1 : 1 - clamp((landed - 130) / (FADE - 130));
      if (!seen) return;
      let q = at[i].quad;
      if (f && p.quad) {
        const mx = (p.quad[0][0] + p.quad[2][0]) / 2, my = (p.quad[0][1] + p.quad[2][1]) / 2, arc = Math.sin(Math.PI * f) * 0.35 * p.ox;
        const bx = -(my - at[i].y) * arc, by = (mx - at[i].x) * arc;
        q = q.map((c, n) => {
          const to = [mix(p.quad[n][0], mx, 0.06), mix(p.quad[n][1], my, 0.06)];
          return [mix(c[0], to[0], f) + bx, mix(c[1], to[1], f) + by];
        });
      }
      const shine = Math.max(0.45 * at[i].shine * (1 - f), landed > 0 ? 0.9 * (1 - clamp(landed / 340)) : 0);
      trace(q);
      ctx.globalAlpha = seen * mix(0.92, 1, f);
      ctx.fillStyle = p.tile.hex; ctx.fill();
      if (shine > 0.01) { ctx.fillStyle = `rgba(255,255,255,${shine})`; ctx.fill(); }
      ctx.strokeStyle = `rgba(255,255,255,${0.45 * at[i].up})`; ctx.stroke();
      ctx.globalAlpha = 1;
    });
  }

  // Now and then light runs over the mosaic: the app still has it.
  function drawGlint(now) {
    const { pieces, finder, grid: { cols, rows } } = run, wave = ((now - run.since) % 4200) / 1100 * 1.4 - 0.2;
    if (!finder.view || wave > 1.3) return;
    for (const p of pieces) {
      const light = 0.34 * (1 - clamp(Math.abs((p.tile.col + p.tile.row) / (cols + rows - 2 || 1) - wave) / 0.16));
      if (light < 0.01) continue;
      trace(p.quad);
      ctx.fillStyle = `rgba(255,255,255,${light})`;
      ctx.fill();
    }
  }

  // The photo in ever finer pixels: 5, 10, 20, 40 across, then the picture itself.
  function levels({ mem }) {
    if (mem.levels || !mem.small) return mem.levels;
    const { width, height } = mem.small, long = Math.max(width, height);
    mem.levels = [mem.small];
    for (const n of [40, 20, 10, 5]) {
      const c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(width * n / long)); c.height = Math.max(2, Math.round(height * n / long));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(mem.levels[0], 0, 0, c.width, c.height);
      mem.levels.unshift(c);
    }
    return mem.levels;
  }

  // A photo growing out of its tile: from the square of the tile to its own shape, a bit larger.
  function drawPhoto(p) {
    const { tile, grow } = p, long = Math.max(tile.w, tile.h), size = mix(1, 1.3, ease(grow));
    const hx = 0.5 * mix(0.95, size * tile.w / long, ease(grow)), hy = 0.5 * mix(0.95, size * tile.h / long, ease(grow));
    const u = tile.col + 0.5, v = tile.row + 0.5, q = p.frame = corners(u - hx, v - hy, u + hx, v + hy);
    const ax = [(q[1][0] - q[0][0] + q[2][0] - q[3][0]) / 2, (q[1][1] - q[0][1] + q[2][1] - q[3][1]) / 2];
    const ay = [(q[3][0] - q[0][0] + q[2][0] - q[1][0]) / 2, (q[3][1] - q[0][1] + q[2][1] - q[1][1]) / 2];
    const mx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, my = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    const list = levels(tile);
    if (list) {
      const step = grow * (list.length - 1), i = Math.min(list.length - 2, Math.floor(step));
      ctx.save();
      ctx.transform(ax[0], ax[1], ay[0], ay[1], mx - (ax[0] + ay[0]) / 2, my - (ax[1] + ay[1]) / 2);
      ctx.globalAlpha = clamp(grow * 9);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(list[i], 0, 0, 1, 1);
      ctx.globalAlpha *= clamp((step - i) * 1.6);
      ctx.imageSmoothingEnabled = i === list.length - 2;
      ctx.drawImage(list[i + 1], 0, 0, 1, 1);
      ctx.restore();
    }
    trace(q);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = `rgba(255,255,255,${0.85 * clamp(grow * 6)})`;
    ctx.stroke();
  }

  /* ---------- fingers ---------- */

  // Two fingers magnify the camera picture.
  const fingers = new Map();
  let pinch = null;
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

  root.addEventListener('pointerdown', (e) => {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = fingers.size === 2 && run ? { from: spread(), zoom: run.zoom } : null;
  });
  root.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch || !run) return;
    const next = Math.max(1, Math.min(4, pinch.zoom * spread() / Math.max(20, pinch.from)));
    run.finder.zoomBy(next / run.zoom);
    run.zoom = next;
  });
  for (const type of ['pointerup', 'pointercancel']) root.addEventListener(type, (e) => { fingers.delete(e.pointerId); pinch = null; });

  // A tap on a tile opens its photo from any distance.
  overlay.addEventListener('click', (e) => {
    if (!run || run.photo || !run.finder.locked) return;
    const { W, H, k, pull } = run, hit = run.finder.tileAt((W / 2 + (e.clientX - W / 2) / pull) / k, (H / 2 + (e.clientY - H / 2) / pull) / k);
    const piece = hit && run.pieces.find((p) => p.tile.row === hit.row && p.tile.col === hit.col);
    if (piece) reveal(piece);
  });

  $('s-close').addEventListener('click', close);
  new ResizeObserver(resize).observe(root);

  return { open, close, get isOpen() { return !!run; }, get session() { return run; } };
})();
