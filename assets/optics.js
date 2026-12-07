/* Aperture light engine.
   One fixed canvas holds a cloud of light particles. Each section that carries
   data-scene names an optical phenomenon; scrolling morphs the cloud from one
   phenomenon into the next. Flat fields (the Turrell opening, fringes, Airy
   rings, the wafer, the Ganzfeld room) are drawn crisp underneath the cloud.
   Scenes: aperture, dispersion, focus, interference, scan, diffraction, ganzfeld, sensor, rest.
   Shared with the slides: a deck only needs sections with data-scene.
   <body data-wall> keeps the graphite wall of the rest scene behind the dispersion, focus and sensor scenes too. */
(() => {
  const cv = document.getElementById('light'); if (!cv) return;
  const ctx = cv.getContext('2d');
  const RMQ = matchMedia('(prefers-reduced-motion: reduce)');
  let RM = RMQ.matches;
  const FINE = matchMedia('(pointer: fine)').matches;
  const ro = document.getElementById('readout');
  /* <body data-room>: a deck read across a room. Canvas labels follow the readout's type size,
     quiet (rest) rooms are not dimmed on phones, and the scan readout counts against its total. */
  const ROOM = document.body.hasAttribute('data-room');
  const WALL = document.body.hasAttribute('data-wall');
  const LF = () => ROOM && ro ? Math.max(11, parseFloat(getComputedStyle(ro).fontSize) || 11) : 11;
  const SC = ['aperture', 'dispersion', 'focus', 'interference', 'scan', 'diffraction', 'ganzfeld', 'sensor', 'rest'];
  const SI = Object.fromEntries(SC.map((s, i) => [s, i]));

  /* colour of a wavelength, nm -> sRGB */
  function wl(l) {
    let r = 0, g = 0, b = 0;
    if (l < 440) { r = -(l - 440) / 60; b = 1 } else if (l < 490) { g = (l - 440) / 50; b = 1 } else if (l < 510) { g = 1; b = -(l - 510) / 20 }
    else if (l < 580) { r = (l - 510) / 70; g = 1 } else if (l < 645) { r = 1; g = -(l - 645) / 65 } else r = 1;
    const f = l < 420 ? .3 + .7 * (l - 380) / 40 : l > 700 ? .3 + .7 * (780 - l) / 80 : 1;
    return [r, g, b].map(v => 255 * Math.pow(v * f, .8));
  }
  window.OpticsColor = wl;

  const rng = s => () => { s = (s * 16807) % 2147483647; return s / 2147483647 };
  const gauss = r => { const u = r() || 1e-9, v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283 * v) };
  const sm = t => t * t * (3 - 2 * t);
  const mixc = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  function J1(x) {
    const ax = Math.abs(x);
    if (ax < 8) { const y = x * x; return x * (72362614232 + y * (-7895059235 + y * (242396853.1 + y * (-2972611.439 + y * (15704.4826 + y * -30.16036606))))) / (144725228442 + y * (2300535178 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y))))) }
    const z = 8 / ax, y = z * z, xx = ax - 2.356194491, a = 1 + y * (.183105e-2 + y * (-.3516396496e-4 + y * (.2457520174e-5 + y * -.240337019e-6))), b = .04687499995 + y * (-.2002690873e-3 + y * (.8449199096e-5 + y * (-.88228987e-6 + y * .105787412e-6)));
    return Math.sqrt(.636619772 / ax) * (Math.cos(xx) * a - z * Math.sin(xx) * b) * (x < 0 ? -1 : 1);
  }

  /* hero light programs: wall colour and the opening's rim-to-core stops */
  const PROGS = [
    { name: 'graphite', wall: [43, 46, 51], halo: [120, 150, 130], st: [[200, 90, 190], [120, 110, 200], [70, 175, 160], [200, 255, 230], [240, 255, 248]] },
    { name: 'ember', wall: [99, 97, 96], halo: [210, 120, 70], st: [[192, 92, 90], [226, 84, 62], [242, 124, 58], [252, 160, 72], [255, 178, 92]] },
    { name: 'violet', wall: [40, 18, 92], halo: [200, 60, 220], st: [[34, 56, 255], [110, 62, 240], [214, 64, 230], [255, 92, 222], [255, 124, 232]] }];
  /* room colours come from the tokens in optics.css (read on load, resize and OpticsLight.refresh) */
  let ROOMC = [15, 16, 18], WALLC = [43, 46, 51], MOTE = [154, 156, 162];
  function hex(v, d) { const m = /^#?([0-9a-f]{6})$/i.exec((v || '').trim()); return m ? [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)) : d }
  function tokens() {
    const cs = getComputedStyle(document.documentElement), tk = (n, d) => hex(cs.getPropertyValue(n), d);
    ROOMC = tk('--room', ROOMC); WALLC = tk('--wall-graphite', WALLC); MOTE = tk('--mote', MOTE);
    PROGS[0].wall = WALLC; PROGS[1].wall = tk('--wall-ember', PROGS[1].wall); PROGS[2].wall = tk('--wall-violet', PROGS[2].wall);
  }
  function program(t) {
    if (RM) return PROGS[0];
    const T = t / 8, i = Math.floor(T) % 3, j = (i + 1) % 3, f = T - Math.floor(T), k = f < .72 ? 0 : sm((f - .72) / .28), A = PROGS[i], B = PROGS[j];
    return { name: k < .5 ? A.name : B.name, wall: mixc(A.wall, B.wall, k), halo: mixc(A.halo, B.halo, k), st: A.st.map((c, n) => mixc(c, B.st[n], k)) };
  }

  let W, H, S, N, P = [], E, F2, DF, WF, SUN, SN, FO, PROG = PROGS[0], SCX = 0;
  let mx = -1e4, my = -1e4, pmx = null, lam = 440, lamT = 440, tilt = 0, tiltT = 0, warm = false;
  let img, buf, limg, lbuf, lw, lh, K = [], cur = { a: 0, b: 0, k: 0, ia: 0, ib: 0 }, forced = null;
  const oc = document.createElement('canvas'), oh = document.createElement('canvas');

  function layout() {
    const r = rng(42), mob = W < 760;
    N = Math.round(Math.min(24000, Math.max(8000, W * H / 40))); P = [];
    const RX = mob ? W * .5 : W * .7, RY = mob ? H * .3 : H * .44;      // where the light sits
    // aperture
    const rx = mob ? W * .4 : Math.min(W * .24, H * .36); E = { ax: mob ? W * .5 : W * .66, ay: mob ? H * .32 : H * .44, rx };
    // dispersion
    const gx = mob ? W * .1 : W * .5, gy = mob ? H * .18 : H * .3;
    // focus
    const fx = mob ? W * .5 : W * .72, fy = RY, A = H * (mob ? .22 : .3); FO = { fx, fy, A, x0: mob ? -.05 * W : .46 * W, x1: mob ? 1.05 * W : 1.06 * W, sh: mob ? .35 : .9 };
    // interference
    F2 = { cx: RX, cy: RY, R: mob ? W * .4 : Math.min(W * .24, H * .37), per: mob ? 16 : 24 };
    // scan
    { const R0 = mob ? W * .4 : Math.min(W * .22, H * .36), D = [], r2 = rng(9);
      const TY = ['particle', 'scratch', 'pit', 'residue', 'particle', 'bridge', 'particle', 'void', 'scratch'];
      for (let i = 0; i < 9; i++) { let u, v; do { u = (r2() * 2 - 1) * .85; v = (r2() * 2 - 1) * .85 } while (u * u + v * v > .72); D.push({ x: RX + u * R0, y: RY + v * R0, s: .6 + r2() * 1.4, type: TY[i], size: (.08 + r2() * .5).toFixed(2) }) }
      D.sort((a, b) => a.x - b.x); WF = { x: RX, y: RY, R: R0, D, found: 0 }; }
    // diffraction
    DF = { x: RX, y: RY, r: (mob ? W * .42 : Math.min(W * .27, H * .42)) / 16 };
    // sensor: a pixel array on the instrument, the model reads it on board
    { const n = 12, c = mob ? Math.floor(W * .6 / n) : Math.floor(Math.min(W * .3, H * .5) / n); SN = { x: RX, y: RY, n, c } }
    // ganzfeld sun
    SUN = { x: mob ? W * .72 : W * .72, y: mob ? H * .16 : H * .3, r: Math.min(W, H) * (mob ? .13 : .14) };

    const C1 = [255, 236, 214], TEAL = wl(495), VIO = [196, 116, 255], BL = wl(450);
    for (let i = 0; i < N; i++) {
      const p = { l: 420 + r() * 240, ph: r() * 6.28, s: [], c: [] };
      // aperture: uniform disc, the rest is dust on the wall
      if (i < N * .86) { const a = r() * 6.283, rr = Math.sqrt(r()); p.r0 = rr; p.s.push([E.ax + Math.cos(a) * rx * rr, E.ay + Math.sin(a) * rx * rr, .55]) }
      else { p.r0 = -1; p.s.push([r() * W, r() * H, .12]) }
      p.c.push(null);
      // dispersion: a white beam meets a grating and fans into a measured spectrum
      if (i < N * .05) { const t = r(); p.s.push([gx + gauss(r) * 1.4, gy - (gy + 20) * t, .3]); p.c.push(C1) }
      else { const k = (p.l - 420) / 240, th = -.12 + k * .6 + gauss(r) * .012, d = Math.pow(r(), .7) * (W - gx) * 1.08; p.s.push([gx + Math.cos(th) * d, gy + Math.sin(th) * d, 1.05]); p.c.push(wl(p.l)) }
      // focus: rays converge through a waist and diverge again
      { const nR = 15, j = (r() * nR) | 0, u = j / (nR - 1) * 2 - 1, LS = [450, 530, 620], lr = LS[(r() * 3) | 0], sx = fx + (lr - 530) * (mob ? .35 : .9);   // three wavelengths, each with its own waist: chromatic focal shift
        const x0 = (mob ? -.05 : .46) * W, x = x0 + r() * W * (mob ? 1.1 : .6), sl = u * A / (W * (mob ? .5 : .3));
        p.s.push([x, fy + (x - sx) * sl + gauss(r) * .45, .3]); p.c.push(wl(lr)) }
      // interference: fringes, stored in beam coordinates and turned by the misalignment
      { let u, v, ok = false; for (let k = 0; k < 40 && !ok; k++) { const a = r() * 6.283, rr = Math.sqrt(r()); u = Math.cos(a) * rr * F2.R; v = Math.sin(a) * rr * F2.R; const env = Math.exp(-(u * u + v * v) / (F2.R * F2.R * .7)), I = Math.pow(Math.cos(Math.PI * v / F2.per), 2) * env; ok = r() < I }
        p.s.push([u, v, .75, 'f']); p.c.push(TEAL) }
      // dark-field scan: wafer rim, the scan line, light scattered by each defect
      { const q = r(); let pt;
        if (q < .3) { const a = r() * 6.283; pt = [WF.x + Math.cos(a) * WF.R, WF.y + Math.sin(a) * WF.R, .35] }
        else if (q < .55) pt = [0, WF.y + (r() * 2 - 1) * WF.R * .98, .55, 'scan'];
        else { const d = WF.D[(r() * WF.D.length) | 0]; pt = [d.x + gauss(r) * 3 * d.s, d.y + gauss(r) * 3 * d.s, .6] }
        p.s.push(pt); p.c.push(VIO) }
      // diffraction: sampled from the Airy pattern, rings boosted to show on screen
      { let x, ok = false; for (let k = 0; k < 60 && !ok; k++) { x = .02 + r() * 16; const j = 2 * J1(x) / x, I = j * j; ok = r() < Math.min(1, Math.pow(I, .32) * x * .22 + .002) }
        const a = r() * 6.283; p.s.push([DF.x + Math.cos(a) * x * DF.r, DF.y + Math.sin(a) * x * DF.r, .55]); p.c.push(BL) }
      // ganzfeld: the room becomes one colour, a pink sun hangs in it
      if (i < N * .3) { const a = r() * 6.283, rr = Math.sqrt(r()); p.s.push([SUN.x + Math.cos(a) * SUN.r * rr, SUN.y + Math.sin(a) * SUN.r * rr, 1.1]); p.c.push([246, 150, 226]) }
      else { p.s.push([r() * W, r() * H, 1]); p.c.push([44, 196, 222]) }
      // sensor: the beam converges onto one pixel neighbourhood
      { const t = Math.pow(r(), .6), x0 = SN.x - (mob ? W * .55 : W * .34), sp = (1 - t) * SN.c * 3.5; p.s.push([x0 + (SN.x - x0) * t, SN.y + gauss(r) * (sp + SN.c * .35), i % 2 ? .3 : 0]); p.c.push(TEAL) }
      // rest: a few motes drifting in the dark room
      p.s.push([r() * W, r() * H, i % 3 ? 0 : .16]); p.c.push(MOTE);
      P.push(p);
    }
  }

  /* scroll keyframes: each scene section holds its light while it fills the view */
  function keys() {
    const vh = innerHeight; K = [];
    document.querySelectorAll('[data-scene]').forEach(el => {
      const top = el.getBoundingClientRect().top + scrollY, bot = top + el.offsetHeight;
      const a = top - vh * .35, b = Math.max(a, bot - vh * .75);
      K.push({ s: SI[el.dataset.scene] ?? SI.rest, a, b, el });
    });
  }
  function where(y) {
    if (!K.length) return { ia: 0, ib: 0, k: 0 };
    if (y <= K[0].b) return { ia: 0, ib: 0, k: 0 };
    for (let i = 0; i < K.length; i++) {
      if (y >= K[i].a && y <= K[i].b) return { ia: i, ib: i, k: 0 };
      if (i + 1 < K.length && y > K[i].b && y < K[i + 1].a) return { ia: i, ib: i + 1, k: sm((y - K[i].b) / (K[i + 1].a - K[i].b)) };
    }
    const l = K.length - 1; return { ia: l, ib: l, k: 0 };
  }

  function size(w, h, s) {
    W = Math.max(1, w); H = Math.max(1, h); S = s;   // a hidden or collapsed window reports 0 × 0
    cv.width = Math.round(W * S); cv.height = Math.round(H * S);
    oh.width = cv.width; oh.height = cv.height; img = oh.getContext('2d').createImageData(cv.width, cv.height); buf = new Float32Array(cv.width * cv.height * 3);
    lw = Math.ceil(W / 8); lh = Math.ceil(H / 8); oc.width = lw; oc.height = lh; limg = oc.getContext('2d').createImageData(lw, lh); lbuf = new Float32Array(lw * lh * 3);
    tokens(); layout();
  }
  function resize() { size(innerWidth, innerHeight, Math.min(1.25, devicePixelRatio || 1)); keys(); frame(performance.now()) }

  const tmp = { a: null };
  function blur(b, w, h) {
    if (!tmp.a || tmp.a.length !== b.length) tmp.a = new Float32Array(b.length);
    const t = tmp.a, R = 2, n = 2 * R + 1;
    for (let y = 0; y < h; y++) for (let c = 0; c < 3; c++) { let s = 0; for (let x = -R; x <= R; x++) s += b[(y * w + Math.min(w - 1, Math.max(0, x))) * 3 + c];
      for (let x = 0; x < w; x++) { t[(y * w + x) * 3 + c] = s / n; s += b[(y * w + Math.min(w - 1, x + R + 1)) * 3 + c] - b[(y * w + Math.max(0, x - R)) * 3 + c] } }
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let y = -R; y <= R; y++) s += t[(Math.min(h - 1, Math.max(0, y)) * w + x) * 3 + c];
      for (let y = 0; y < h; y++) { b[(y * w + x) * 3 + c] = s / n; s += t[(Math.min(h - 1, y + R + 1) * w + x) * 3 + c] - t[(Math.max(0, y - R) * w + x) * 3 + c] } }
  }

  function ap(rr, C0) {
    const s = PROG.st, st = [[0, mixc(s[0], C0, warm ? .18 : 0)], [.45, s[1]], [.8, s[2]], [.95, s[3]], [1, s[4]]];
    let j = 0; while (j < st.length - 2 && rr > st[j + 1][0]) j++;
    const a = st[j], b = st[j + 1], k = Math.min(1, Math.max(0, (rr - a[0]) / (b[0] - a[0]))); return mixc(a[1], b[1], k);
  }
  function at(p, i, C0, ct, st) {
    const q = p.s[i];
    if (i === 0) return [q[0], q[1], q[2], p.r0 < 0 ? PROG.halo : ap(p.r0, C0)];
    if (q[3] === 'scan') return [SCX, q[1], SCX < WF.x + WF.R - 2 ? q[2] : 0, p.c[i]];
    if (q[3] === 'f') return [F2.cx + q[0] * ct - q[1] * st, F2.cy + q[0] * st + q[1] * ct, q[2], p.c[i]];
    return [q[0], q[1], q[2], p.c[i]];
  }

  function poly(pts) { ctx.beginPath(); pts.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath() }

  /* dark-field inspection: black wafer, die grid, sweeping scan line, defects found and classified */
  function drawWafer(f) {
    const V = [196, 116, 255], a = x => `rgba(${V},${x * f})`;
    ctx.fillStyle = `rgba(14,10,22,${f})`; ctx.fillRect(0, 0, W, H);
    ctx.beginPath(); ctx.arc(WF.x, WF.y, WF.R, 0, 7); ctx.fillStyle = `rgba(22,16,34,${f})`; ctx.fill(); ctx.save(); ctx.clip();
    const dz = WF.R / 7; ctx.strokeStyle = a(.13); ctx.lineWidth = 1; ctx.beginPath();
    for (let x = WF.x - WF.R; x < WF.x + WF.R; x += dz) { ctx.moveTo(x, WF.y - WF.R); ctx.lineTo(x, WF.y + WF.R) }
    for (let y = WF.y - WF.R; y < WF.y + WF.R; y += dz) { ctx.moveTo(WF.x - WF.R, y); ctx.lineTo(WF.x + WF.R, y) }
    ctx.stroke();
    if (SCX < WF.x + WF.R - 2) { const sg = ctx.createLinearGradient(SCX - 60, 0, SCX, 0); sg.addColorStop(0, a(0)); sg.addColorStop(1, a(.18)); ctx.fillStyle = sg; ctx.fillRect(SCX - 60, WF.y - WF.R, 60, WF.R * 2); ctx.fillStyle = a(.95); ctx.fillRect(SCX - 1, WF.y - WF.R, 2, WF.R * 2) }
    ctx.restore();
    ctx.strokeStyle = a(.5); ctx.beginPath(); ctx.arc(WF.x, WF.y, WF.R, 0, 7); ctx.stroke();
    ctx.font = LF() + 'px "Martian Mono", monospace'; ctx.textBaseline = 'middle';
    /* data-room: labels hold their contrast, stay off the scan line, inside the wafer and clear of each other */
    const fh = LF(), live = SCX < WF.x + WF.R - 2, taken = ROOM ? WF.D.filter(d => d.x <= SCX).map(d => { const b = 10 + 6 * d.s; return [d.x - b, d.y - b, d.x + b, d.y + b] }) : [];
    const hit = r => taken.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
    const inWafer = r => [[r[0], r[1]], [r[2], r[1]], [r[0], r[3]], [r[2], r[3]]].every(([x, y]) => (x - WF.x) ** 2 + (y - WF.y) ** 2 < (WF.R - 6) ** 2);
    function place(d, b, tw) {
      const h = fh * 1.3, c = [[d.x - b - 8 - tw, d.y], [d.x + b + 8, d.y], [d.x - tw / 2, d.y - b - h * .7], [d.x - tw / 2, d.y + b + h * .7], [d.x - b - 8 - tw, d.y - h], [d.x - b - 8 - tw, d.y + h]];
      for (const [x, y] of c) { const r = [x - 3, y - h / 2, x + tw + 3, y + h / 2];
        if (!hit(r) && inWafer(r) && !(live && SCX > r[0] - 6 && SCX < r[2] + 6)) { taken.push(r); return [x, y] } }
      return [c[0][0], c[0][1]];
    }
    WF.D.forEach((d, i) => {
      if (d.x > SCX) return;
      const age = Math.min(1, (SCX - d.x) / 40), g = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, 14 * d.s);
      g.addColorStop(0, `rgba(255,240,255,${f})`); g.addColorStop(.3, a(.9)); g.addColorStop(1, a(0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(d.x, d.y, 14 * d.s, 0, 7); ctx.fill();
      if (W >= 760 || i % 2 === 0) { const b = 10 + 6 * d.s, k = ROOM ? Math.max(.85, age) : age; ctx.strokeStyle = `rgba(240,230,255,${.8 * k * f})`; ctx.lineWidth = 1; ctx.strokeRect(d.x - b, d.y - b, b * 2, b * 2);
        ctx.fillStyle = `rgba(240,230,255,${.85 * (ROOM ? 1 : age) * f})`; const lb = d.type + ' ' + d.size + ' µm', tw = ctx.measureText(lb).width;
        if (ROOM) { const [lx, ly] = place(d, b, tw); ctx.fillText(lb, lx, ly) }
        else { const lx = d.x + b + 6 + tw > W - 8 ? d.x - b - 6 - tw : d.x + b + 6; ctx.fillText(lb, lx, d.y - b + 5) } }
    });
  }

  /* AI on the instrument: a 12x12 pixel array, the spot read and classified on board */
  function drawSensor(f, t) {
    const { x, y, n, c } = SN, x0 = x - n * c / 2, y0 = y - n * c / 2, T = [70, 175, 160];
    const sx = x + Math.sin(t * .5) * c * .6, sy = y + Math.cos(t * .37) * c * .5;
    ctx.fillStyle = `rgba(10,14,13,${f})`; ctx.fillRect(x0 - 10, y0 - 10, n * c + 20, n * c + 20);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const cx = x0 + (i + .5) * c, cy = y0 + (j + .5) * c, d2 = ((cx - sx) ** 2 + (cy - sy) ** 2) / (c * c * 2.2), I = Math.exp(-d2);
      ctx.fillStyle = `rgba(${T.map(v => (v * (.08 + .92 * I) + 200 * I * I) | 0)},${f})`; ctx.fillRect(x0 + i * c + 1, y0 + j * c + 1, c - 2, c - 2);
    }
    ctx.strokeStyle = `rgba(200,255,230,${.7 * f})`; ctx.lineWidth = 1; const b = c * 1.6; ctx.strokeRect(sx - b, sy - b, b * 2, b * 2);
    ctx.font = LF() + 'px "Martian Mono", monospace'; ctx.textBaseline = 'top'; ctx.fillStyle = `rgba(220,245,236,${.85 * f})`;
    ctx.fillText('centroid ' + ((sx - x) / c).toFixed(2) + ', ' + ((sy - y) / c).toFixed(2) + ' px · in spec', x0, y0 + n * c + 18);
  }

  function frame(now) {
    const t = RM ? 0 : now / 1000;
    cur = forced || where(scrollY);
    const A = K.length ? K[cur.ia].s : 0, B = K.length ? K[cur.ib].s : 0, k = cur.k;
    const wt = s => (A === s ? 1 - k : 0) + (B === s ? k : 0);
    PROG = program(t);
    lam += (lamT - lam) * .06; tilt += (tiltT - tilt) * .12; tiltT *= .94;
    const scanP = RM ? 1 : Math.min(1, (t % 7) / 5.5); SCX = WF.x - WF.R + 2 * WF.R * scanP;
    const C0 = wl(lam), ct = Math.cos(tilt), st = Math.sin(tilt);
    buf.fill(0); lbuf.fill(0); const cw = cv.width, ch = cv.height;
    for (let i = 0; i < N; i++) {
      const p = P[i], a0 = at(p, A, C0, ct, st), b0 = A === B ? a0 : at(p, B, C0, ct, st);
      let x = a0[0] + (b0[0] - a0[0]) * k, y = a0[1] + (b0[1] - a0[1]) * k, a = a0[2] + (b0[2] - a0[2]) * k;
      if (a <= 0) continue;
      const cr = a0[3][0] + (b0[3][0] - a0[3][0]) * k, cg = a0[3][1] + (b0[3][1] - a0[3][1]) * k, cb = a0[3][2] + (b0[3][2] - a0[3][2]) * k;
      x += Math.sin(t * .7 + p.ph) * 1.2; y += Math.cos(t * .6 + p.ph * 1.3) * 1.2;
      const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
      if (d2 < 9000) { const d = Math.sqrt(d2) || 1, f = (1 - d / 95) * 18; x += dx / d * f; y += dy / d * f; a *= 1.4 }
      const px = (x * S) | 0, py = (y * S) | 0; if (px < 0 || py < 0 || px >= cw || py >= ch) continue;
      const lo = (((y / 8) | 0) * lw + ((x / 8) | 0)) * 3; lbuf[lo] += cr * a * .42; lbuf[lo + 1] += cg * a * .42; lbuf[lo + 2] += cb * a * .42;
      const o = (py * cw + px) * 3; buf[o] += cr * a * .3; buf[o + 1] += cg * a * .3; buf[o + 2] += cb * a * .3;
    }
    blur(lbuf, lw, lh); blur(lbuf, lw, lh);
    const L = limg.data; for (let i = 0, j = 0; i < lbuf.length; i += 3, j += 4) { L[j] = Math.min(255, lbuf[i]); L[j + 1] = Math.min(255, lbuf[i + 1]); L[j + 2] = Math.min(255, lbuf[i + 2]); L[j + 3] = 255 }
    oc.getContext('2d').putImageData(limg, 0, 0);
    const d = img.data; for (let i = 0, j = 0; i < buf.length; i += 3, j += 4) { d[j] = Math.min(255, buf[i]); d[j + 1] = Math.min(255, buf[i + 1]); d[j + 2] = Math.min(255, buf[i + 2]); d[j + 3] = 255 }
    oh.getContext('2d').putImageData(img, 0, 0);

    ctx.globalCompositeOperation = 'source-over'; ctx.fillStyle = `rgb(${ROOMC})`; ctx.fillRect(0, 0, cw, ch);
    ctx.save(); ctx.scale(S, S);
    const f0 = wt(SI.aperture), fG = wt(SI.ganzfeld), fI = wt(SI.interference), fD = wt(SI.diffraction), fS = wt(SI.scan), fN = wt(SI.sensor), fR = wt(SI.rest), fF = wt(SI.focus);
    // the Turrell opening: knife-edged, bright at the rim, a different hue at the core
    if (f0 > 0) {
      ctx.fillStyle = `rgba(${PROG.wall.map(v => v | 0)},${f0})`; ctx.fillRect(0, 0, W, H);
      const hw = ctx.createRadialGradient(E.ax, E.ay, E.rx, E.ax, E.ay, E.rx * 2.2); hw.addColorStop(0, `rgba(${PROG.halo.map(v => v | 0)},${.22 * f0})`); hw.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = hw; ctx.fillRect(0, 0, W, H);
      const ox = E.ax + (warm ? (mx - E.ax) * .04 : 0), oy = E.ay + (warm ? (my - E.ay) * .04 : 0);
      const g = ctx.createRadialGradient(ox, oy, 0, E.ax, E.ay, E.rx); [0, .45, .8, .95, 1].forEach(o => g.addColorStop(o, `rgba(${ap(o, C0).map(v => v | 0)},${f0})`));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(E.ax, E.ay, E.rx, 0, 7); ctx.fill();
    }
    // <body data-wall>: the graphite wall of the rest scene also stays up behind the dispersion, focus and sensor light
    const fW = WALL ? Math.max(fR, wt(SI.dispersion), fF, fN) : fR;
    if (fW > 0) { ctx.fillStyle = `rgba(${WALLC},${.5 * fW})`; ctx.fillRect(0, 0, W, H) }
    if (fF > 0) {   // the ray fan, drawn: three wavelengths, each through its own waist
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = 1;
      [450, 530, 620].forEach(l => { const c = wl(l), sx = FO.fx + (l - 530) * FO.sh;
        for (let j = 0; j < 15; j++) { const u = j / 14 * 2 - 1, sl = u * FO.A / (W * (W < 760 ? .5 : .3));
          const g = ctx.createLinearGradient(FO.x0, 0, FO.x1, 0); g.addColorStop(0, `rgba(${c.map(v => v | 0)},0)`); g.addColorStop(.25, `rgba(${c.map(v => v | 0)},${.55 * fF})`); g.addColorStop(1, `rgba(${c.map(v => v | 0)},${.35 * fF})`);
          ctx.strokeStyle = g; ctx.beginPath(); ctx.moveTo(FO.x0, FO.fy + (FO.x0 - sx) * sl); ctx.lineTo(FO.x1, FO.fy + (FO.x1 - sx) * sl); ctx.stroke() } });
      ctx.restore();
    }
    if (fS > 0) drawWafer(fS);
    if (fN > 0) drawSensor(fN, t);
    if (fI > 0) {
      ctx.save(); ctx.translate(F2.cx, F2.cy); ctx.beginPath(); ctx.arc(0, 0, F2.R, 0, 7); ctx.clip(); ctx.rotate(tilt);
      const G = wl(495), lg = ctx.createLinearGradient(0, -F2.R, 0, F2.R), n = Math.ceil(2 * F2.R / F2.per) * 8;
      for (let i = 0; i <= n; i++) { const v = -F2.R + 2 * F2.R * i / n, I = Math.pow(Math.cos(Math.PI * v / F2.per), 2); lg.addColorStop(i / n, `rgba(${G.map(c => c * I | 0)},${fI})`) }
      ctx.fillStyle = lg; ctx.fillRect(-F2.R * 1.5, -F2.R * 1.5, F2.R * 3, F2.R * 3);
      const rg = ctx.createRadialGradient(0, 0, F2.R * .2, 0, 0, F2.R); rg.addColorStop(0, `rgba(${ROOMC},0)`); rg.addColorStop(1, `rgba(${ROOMC},${.92 * fI})`); ctx.fillStyle = rg; ctx.fillRect(-F2.R, -F2.R, F2.R * 2, F2.R * 2); ctx.restore();
    }
    if (fD > 0) {
      const Bc = wl(450), rg = ctx.createRadialGradient(DF.x, DF.y, 0, DF.x, DF.y, DF.r * 16);
      for (let i = 0; i <= 96; i++) { const x = Math.max(.001, 16 * i / 96), j = 2 * J1(x) / x, I = Math.min(1, Math.pow(j * j, .32)); rg.addColorStop(i / 96, `rgba(${Bc.map(c => Math.min(255, c * I + 255 * Math.pow(I, 6) * .6) | 0)},${fD * I})`) }
      ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
    }
    if (fG > 0) {
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, `rgba(8,140,196,${fG})`); g.addColorStop(.75, `rgba(44,196,222,${fG})`); g.addColorStop(1, `rgba(150,232,236,${fG})`); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const s0 = ctx.createRadialGradient(SUN.x - SUN.r * .1, SUN.y - SUN.r * .15, 0, SUN.x, SUN.y, SUN.r); s0.addColorStop(0, `rgba(255,246,252,${fG})`); s0.addColorStop(.55, `rgba(246,150,226,${fG})`); s0.addColorStop(1, `rgba(232,112,214,${fG})`);
      ctx.fillStyle = s0; ctx.beginPath(); ctx.arc(SUN.x, SUN.y, SUN.r, 0, 7); ctx.fill();
    }
    ctx.restore();
    const ff = Math.max(f0, fG, fI, fD, fS, fN);
    ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 1 - Math.max(ff, fF) * .9; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(oc, 0, 0, cw, ch);
    ctx.globalAlpha = 1 - ff * .55; ctx.drawImage(oh, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

    /* phone: the copy scrolls up over the light, so the room dims as the reading starts */
    if (W < 760 && fG < .5) { const key = k < .5 ? K[cur.ia] : K[cur.ib], c = key && !(ROOM && key.s === SI.rest) && key.el.firstElementChild;
      if (c) { const top = c.getBoundingClientRect().top, dim = Math.max(0, Math.min(key.s === SI.dispersion ? .6 : 1, (H * .62 - top) / (H * .3)));
        if (dim > 0) { ctx.fillStyle = `rgba(${ROOMC},${dim * .86})`; ctx.fillRect(0, 0, cw, ch) } } }
    document.body.classList.toggle('is-day', fG > .5);
    if (ro) {
      const key = k < .5 ? K[cur.ia] : K[cur.ib], s = key ? key.s : 0;
      let txt = (key && key.el.dataset.readout) || '';
      if (s === SI.aperture) txt = 'program ' + PROG.name + ' · ' + txt;
      if (s === SI.interference) txt += ' · tilt ' + (tilt * 1e3).toFixed(1) + ' mrad';
      if (s === SI.sensor) txt += ' · in spec · ' + (1.6 + .3 * Math.sin(performance.now() / 900)).toFixed(1) + ' ms';
      if (s === SI.scan) { WF.found = WF.D.filter(d => d.x < SCX).length; txt += ' · ' + WF.found + (ROOM ? ' of ' + WF.D.length : '') + ' found' }
      if (ro.textContent !== txt) ro.textContent = txt;
    }
  }

  let raf = 0;
  const loop = n => { frame(n); raf = requestAnimationFrame(loop) };
  function start() { cancelAnimationFrame(raf); raf = 0; if (RM) frame(0); else raf = requestAnimationFrame(loop) }

  addEventListener('pointermove', e => {
    if (!FINE) return;
    mx = e.clientX; my = e.clientY; warm = true;
    const s = K.length ? K[cur.k < .5 ? cur.ia : cur.ib].s : 0;
    if (s === SI.aperture) lamT = 405 + 95 * (e.clientX / innerWidth);
    if (s === SI.interference && pmx !== null) tiltT = Math.max(-.12, Math.min(.12, tiltT + (e.clientX - pmx) * .0012));
    pmx = e.clientX; if (RM) frame(0);
  }, { passive: true });
  document.addEventListener('pointerleave', () => { mx = my = -1e4; pmx = null; warm = false });
  addEventListener('scroll', () => { if (RM) frame(0) }, { passive: true });
  addEventListener('resize', resize);
  new ResizeObserver(() => { keys(); if (RM) frame(0) }).observe(document.body);
  RMQ.addEventListener('change', e => { RM = e.matches; start() });
  document.fonts && document.fonts.ready.then(() => { keys(); if (RM) frame(0) });
  /* the nav steps aside while reading down and returns on the way up */
  const nav = document.querySelector('.nav'); let lastY = scrollY;
  addEventListener('scroll', () => { if (!nav) return; const y = scrollY;
    nav.classList.toggle('is-solid', y > innerHeight * .6);
    nav.classList.toggle('is-hidden', y > innerHeight * .6 && y > lastY + 2);
    if (y < lastY - 2 || y < innerHeight * .6) nav.classList.remove('is-hidden');
    lastY = y }, { passive: true });
  resize(); start();
  /* stills for print and PDF: each element's scene rendered at w × h as the reduced-motion frame.
     Used by the slide decks; the page's own light is restored afterwards. */
  window.OpticsLight = {
    snapshot(els, w = 1920, h = 1080, type = 'image/jpeg', q = .9) {
      const keep = { RM, mx, my, warm, lam, tilt }, out = [];
      RM = true; mx = my = -1e4; warm = false; lam = lamT; tilt = 0;
      size(w, h, 1);
      for (const el of els) {
        const i = K.findIndex(k => k.el === el);
        if (i < 0) { out.push(null); continue }
        forced = { ia: i, ib: i, k: 0 }; frame(0); out.push(cv.toDataURL(type, q));
      }
      forced = null; ({ RM, mx, my, warm, lam, tilt } = keep);
      resize(); return out;
    },
    refresh() { tokens(); layout(); keys(); if (RM) frame(0) }
  };
  /* ?at=<section id> opens a page (or a deck) at that chapter, centred */
  const at0 = new URLSearchParams(location.search).get('at'), el0 = at0 && document.getElementById(at0);
  if (el0) { history.scrollRestoration = 'manual'; const go = () => scrollTo({ top: el0.offsetTop + Math.max(0, (el0.offsetHeight - innerHeight) / 2), behavior: 'instant' }); go(); addEventListener('load', () => { go(); setTimeout(go, 400) }) }
})();
