/* Aperture decks: scientific graphs. Dependency-free SVG renderer.
   Markup and data format: README.md, "Graph slides". Styles: the Graphs block in deck.css.

   <figure class="graph" data-graph="line|scatter|spectrum|histogram|heatmap" data-src="data/x.csv">
     <script type="application/json">{ ... }</script>
     <figcaption class="readout">illustrative data</figcaption>
   </figure>

   - One SVG per figure, drawn at its real pixel size (crisp at any size, prints as vector; heatmaps and the
     spectrum colour strip are embedded images).
   - Tick labels are Martian Mono at --t-mono; axes are thin --ink-dim lines; only faint horizontal grid lines.
   - Series take their colour from the light-family tokens in a fixed order (see PALETTE) and also differ by
     dash pattern (lines) and marker shape (points), so the chart reads without colour.
   - Series are named at their line end (no legend box); labels are pushed apart so they never overlap.
   - Hover or focus the chart: crosshair and a mono readout of the values. Left / right arrows move it.
   - Series draw in (a left-to-right wipe) each time the slide comes into view; prefers-reduced-motion skips it.
   - A figure with a "param" gets a slider; model series that use "$name" re-evaluate while it moves. The slider's
     label names it ("defocus (waves)"); the live value beside it then reads "0.40 waves" (value and unit only), and
     adds the name back only where the label is hidden.
   Public: window.ApertureGraphs = { model(name, fn), init(figure), PALETTE }. */
(() => {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const RM = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const cssVar = (n) => getComputedStyle(root).getPropertyValue(n).trim();

  /* Series colours, in order. Adjacent entries differ in hue and lightness; every series also differs by dash or marker. */
  const PALETTE = ['teal', 'ember', 'violet', 'mint', 'cyan', 'pink', 'blue-violet'];
  const FALLBACK = { teal: '#46afa0', ember: '#f27c3a', violet: '#c474ff', mint: '#c8ffe6', cyan: '#2cc4de', pink: '#f696e2', 'blue-violet': '#786ec8', ink: '#f6f4f8', room: '#0f1012', 'wall-violet': '#28125c', 'room-1': '#16181b' };
  const DASHES = [null, '9 5', '2.5 4', '11 4 2.5 4', '5 3.5 1.5 3.5 1.5 3.5', '16 5', '3 3'];   // in units of line width / 2
  const MARKS = ['circle', 'square', 'triangle', 'diamond', 'cross', 'plus', 'ring'];
  const colour = (n) => { n = String(n); if (n[0] === '#') return n; n = n.replace(/^--/, ''); return cssVar('--' + n) || FALLBACK[n] || n };

  /* colour maps for heatmaps: light-family stops, never the full spectrum */
  const CMAPS = {
    violet: ['room', 'wall-violet', 'blue-violet', 'pink', 'mint'],
    ember: ['room', '#34211b', '#a8451c', 'ember', 'mint'],
    teal: ['room', '#0f3a37', 'teal', 'mint'],
    diverging: ['cyan', '#14697a', 'room-1', '#8a3c18', 'ember']
  };

  /* ---------- models: curves a series can draw, f(x, args) ---------- */
  const J1 = (x) => {   // Bessel J1, rational approximation
    const ax = Math.abs(x);
    if (ax < 8) {
      const y = x * x;
      return x * (72362614232.0 + y * (-7895059235.0 + y * (242396853.1 + y * (-2972611.439 + y * (15704.4826 + y * -30.16036606))))) /
        (144725228442.0 + y * (2300535178.0 + y * (18583304.74 + y * (99447.43394 + y * (376.9991397 + y)))));
    }
    const z = 8 / ax, y = z * z, xx = ax - 2.356194491;
    const p1 = 1 + y * (0.183105e-2 + y * (-0.3516396496e-4 + y * (0.2457520174e-5 + y * -0.240337019e-6)));
    const p2 = 0.04687499995 + y * (-0.2002690873e-3 + y * (0.8449199096e-5 + y * (-0.88228987e-6 + y * 0.105787412e-6)));
    const r = Math.sqrt(0.636619772 / ax) * (Math.cos(xx) * p1 - z * Math.sin(xx) * p2);
    return x < 0 ? -r : r;
  };
  const MODELS = {
    line: (x, a) => (a.m ?? 1) * x + (a.b ?? 0),
    poly: (x, a) => (a.c || [0]).reduce((s, c, i) => s + c * Math.pow(x, i), 0),
    gauss: (x, a) => (a.offset ?? 0) + (a.a ?? 1) * Math.exp(-0.5 * Math.pow((x - (a.mu ?? 0)) / (a.sigma ?? 1), 2)),
    lorentz: (x, a) => (a.offset ?? 0) + (a.a ?? 1) / (1 + Math.pow((x - (a.x0 ?? 0)) / (a.w ?? 1), 2)),
    powerlaw: (x, a) => (a.a ?? 1) * Math.pow(x, a.k ?? -1),
    knee: (x, a) => (a.a ?? 1) / (1 + Math.pow(x / (a.f0 ?? 1), a.n ?? 2)),                       // power-law PSD with a corner
    expdecay: (x, a) => (a.offset ?? 0) + (a.a ?? 1) * Math.exp(-x / (a.tau ?? 1)),
    hyperbola: (x, a) => (a.w0 ?? 1) * Math.sqrt(1 + Math.pow((x - (a.z0 ?? 0)) / (a.zr ?? 1), 2)),   // beam radius through a waist
    /* MTF of a circular aperture, cutoff fc, with defocus W020 in waves (Hopkins-type approximation; illustrative) */
    mtf: (x, a) => {
      const s = x / a.fc;
      if (s >= 1) return 0;
      const base = (2 / Math.PI) * (Math.acos(s) - s * Math.sqrt(1 - s * s));
      const w = a.defocus || 0;
      if (!w) return base;
      const u = 4 * Math.PI * w * s * (1 - s / 2);
      return base * (Math.abs(u) < 1e-6 ? 1 : 2 * J1(u) / u);
    }
  };

  /* ---------- small helpers ---------- */
  const h = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.append(e);
    return e;
  };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const MINUS = '−';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const finite = Number.isFinite;
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = isObj(b[k]) && isObj(a[k]) ? merge(a[k], b[k]) : b[k]; return o };
  const sig = (v, n = 3) => {   // value for a readout: n significant digits, true minus
    if (!finite(v)) return '–';
    const a = Math.abs(v);
    const s = a !== 0 && (a < 1e-3 || a >= 1e5) ? v.toExponential(n - 1).replace('e+', 'e') : String(Number(v.toPrecision(n)));
    return s.replace('-', MINUS);
  };
  const unitOf = (label) => { const m = /\(([^)]*)\)\s*$/.exec(label || ''); return m && m[1] !== '–' ? m[1] : '' };
  const nameOf = (label) => (label || '').replace(/\s*\([^)]*\)\s*$/, '');
  const niceStep = (raw) => { const p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p };
  const niceDomain = (lo, hi, n) => {
    if (lo === hi) { const d = Math.abs(lo) || 1; lo -= d * .5; hi += d * .5 }
    const s = niceStep((hi - lo) / n);
    return [Math.floor(lo / s + 1e-9) * s, Math.ceil(hi / s - 1e-9) * s];
  };
  const linTicks = (d0, d1, n) => {
    const step = niceStep((d1 - d0) / Math.max(2, n)), out = [];
    for (let v = Math.ceil(d0 / step - 1e-9) * step; v <= d1 + step * 1e-9; v += step) out.push(+v.toPrecision(12));
    return { major: out, minor: [], step };
  };
  const logTicks = (d0, d1) => {
    const e0 = Math.ceil(Math.log10(d0) - 1e-9), e1 = Math.floor(Math.log10(d1) + 1e-9), major = [], minor = [];
    const skip = Math.max(1, Math.ceil((e1 - e0 + 1) / 7));
    for (let e = e0; e <= e1; e += skip) major.push(Math.pow(10, e));
    if (skip === 1) for (let e = e0 - 1; e <= e1; e++) for (let m = 2; m < 10; m++) { const v = m * Math.pow(10, e); if (v > d0 && v < d1) minor.push(v) }
    return { major, minor, step: 1 };
  };
  const mkScale = (log, d0, d1, r0, r1) => {
    const a = log ? Math.log10(d0) : d0, b = log ? Math.log10(d1) : d1;
    const f = (v) => r0 + ((log ? Math.log10(v) : v) - a) / (b - a) * (r1 - r0);
    f.inv = (p) => { const t = a + (p - r0) / (r1 - r0) * (b - a); return log ? Math.pow(10, t) : t };
    f.log = log; f.d = [d0, d1];
    return f;
  };
  const hexRGB = (c) => { c = colour(c); const m = /^#([0-9a-f]{6})/i.exec(c); const n = m ? parseInt(m[1], 16) : 0; return [n >> 16 & 255, n >> 8 & 255, n & 255] };
  const cmapFn = (name) => {
    const stops = (CMAPS[name] || CMAPS.violet).map(hexRGB);
    return (t) => { t = clamp(t, 0, 1) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(t)), k = t - i; return stops[i].map((v, j) => Math.round(v + (stops[i + 1][j] - v) * k)) };
  };
  /* Bruton's approximation of the colour of a wavelength (nm); outside 380-780 nm: dim ink */
  const waveRGB = (w) => {
    let r = 0, g = 0, b = 0;
    if (w < 380 || w > 780) return [150, 148, 152];
    if (w < 440) { r = (440 - w) / 60; b = 1 } else if (w < 490) { g = (w - 440) / 50; b = 1 } else if (w < 510) { g = 1; b = (510 - w) / 20 }
    else if (w < 580) { r = (w - 510) / 70; g = 1 } else if (w < 645) { r = 1; g = (645 - w) / 65 } else r = 1;
    const f = w < 420 ? .35 + .65 * (w - 380) / 40 : w > 700 ? .35 + .65 * (780 - w) / 80 : 1;
    return [r, g, b].map((c) => Math.round(255 * Math.pow(c * f, .8)));
  };
  const stripURL = (w, fn) => {   // 1-pixel-high colour strip, one pixel per plot pixel
    const cv = document.createElement('canvas'); cv.width = Math.max(2, w); cv.height = 1;
    const c = cv.getContext('2d'), im = c.createImageData(cv.width, 1);
    for (let i = 0; i < cv.width; i++) { const [r, g, b] = fn(i / (cv.width - 1)); im.data.set([r, g, b, 255], i * 4) }
    c.putImageData(im, 0, 0); return cv.toDataURL();
  };
  let measureCtx;
  const textW = (s, font) => { measureCtx = measureCtx || document.createElement('canvas').getContext('2d'); measureCtx.font = font; return measureCtx.measureText(s).width };

  /* ---------- reading data ---------- */
  function parseCSV(text) {
    return text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).map((l) => l.split(/[,;\t]/).map((c) => c.trim()));
  }
  function applyCSV(cfg, text, d) {
    const rows = parseCSV(text), num = (c) => (c === '' || c == null ? NaN : Number(c));
    const header = rows.length && rows[0].some((c) => c !== '' && isNaN(Number(c))) ? rows.shift() : null;
    const type = cfg.type || 'line';
    if (type === 'heatmap') {
      cfg.z = rows.map((r) => r.map((c) => (c === '' ? null : Number(c))));
      if (!cfg.extent && d.extent) cfg.extent = d.extent.split(',').map(Number);
    } else if (type === 'histogram') {
      cfg.values = rows.map((r) => num(r[0])).filter(finite);
      if (header && !(cfg.x && cfg.x.label)) cfg.x = { ...cfg.x, label: header[0] };
    } else {
      const cols = header ? header.length : rows[0].length, xs = rows.map((r) => num(r[0])), series = [];
      for (let c = 1; c < cols; c++) {
        const name = header ? header[c] : 'series ' + c, y = rows.map((r) => num(r[c]));
        const em = /^(.*?)(?:_err|_sd|_sigma|\s*±)$/.exec(name), parent = em && series.find((s) => s.name === em[1].trim());
        if (parent) parent.err = y; else series.push({ name, x: xs, y });
      }
      cfg.series = series.concat(cfg.series || []);
      if (header && !(cfg.x && cfg.x.label)) cfg.x = { ...cfg.x, label: header[0] };
    }
  }
  async function loadConfig(fig) {
    const d = fig.dataset;
    let cfg = {}, csv = '';
    if (d.src) {
      const r = await fetch(d.src);
      if (!r.ok) throw new Error(d.src + ': ' + r.status);
      const txt = await r.text();
      if (/\.(csv|tsv|txt)(\?|$)/i.test(d.src)) csv = txt; else cfg = JSON.parse(txt);
    }
    const js = fig.querySelector(':scope > script[type="application/json"]');
    if (js) cfg = merge(cfg, JSON.parse(js.textContent));
    const cs = fig.querySelector(':scope > script[type="text/csv"]');
    if (cs) csv = cs.textContent;
    if (d.graph) cfg.type = d.graph;
    if (d.type) cfg.type = d.type;
    cfg.type = cfg.type || 'line';
    if (csv) applyCSV(cfg, csv, d);
    for (const ax of ['x', 'y']) {
      cfg[ax] = { ...cfg[ax] };
      if (d[ax + 'label']) cfg[ax].label = d[ax + 'label'];
      if (d[ax + 'scale']) cfg[ax].scale = d[ax + 'scale'];
      if (d[ax + 'min'] != null) cfg[ax].min = +d[ax + 'min'];
      if (d[ax + 'max'] != null) cfg[ax].max = +d[ax + 'max'];
    }
    if (d.grid === 'false') cfg.grid = false;
    if (d.spectrum) cfg.spectrum = d.spectrum;
    if (d.cmap) cfg.cmap = d.cmap;
    if (d.zlabel) cfg.zlabel = d.zlabel;
    if (d.note) cfg.note = d.note;
    if (d.param) cfg.param = { ...cfg.param, name: d.param };
    if (cfg.param) for (const k of ['label', 'min', 'max', 'step', 'value']) { const v = d['param' + k[0].toUpperCase() + k.slice(1)]; if (v != null) cfg.param[k] = k === 'label' ? v : +v }
    return cfg;
  }

  /* ---------- the graph ---------- */
  let UID = 0;
  const all = [];

  function Graph(fig) {
    this.fig = fig; this.uid = 'g' + (++UID); this.t = 0; this.params = {}; this.hoverPx = null; this.visible = false; this.ready = false;
    all.push(this);
  }
  const P = Graph.prototype;

  P.start = async function () {
    const fig = this.fig;
    try { this.cfg = await loadConfig(fig) } catch (e) { console.error('graphs:', e); this.fail(e.message); return }
    const cfg = this.cfg;
    this.type = cfg.type === 'histogram' ? 'histogram' : cfg.type === 'heatmap' ? 'heatmap' : 'xy';
    fig.classList.add('graph', 'is-' + cfg.type);
    this.view = document.createElement('div');
    this.view.className = 'graph__view';
    this.view.tabIndex = 0;
    this.view.setAttribute('role', 'img');
    this.view.setAttribute('data-own-keys', '');
    this.tip = document.createElement('div');
    this.tip.className = 'graph__tip readout';
    this.tip.hidden = true;
    this.tip.setAttribute('aria-hidden', 'true');
    this.view.append(this.tip);
    fig.prepend(this.view);
    if (cfg.param && cfg.param.name) this.buildParam();
    if (cfg.note && !fig.querySelector('figcaption')) { const c = document.createElement('figcaption'); c.className = 'readout'; c.textContent = cfg.note; fig.append(c) }
    this.bind();
    new ResizeObserver(() => this.ready && this.render()).observe(this.view);
    new IntersectionObserver((es) => es.forEach((en) => {
      this.visible = en.isIntersecting;
      if (!this.ready) return;
      if (this.visible) this.play(); else { cancelAnimationFrame(this.raf); this.setT(RM.matches ? 1 : 0) }
    }), { threshold: .45 }).observe(fig);
    this.t = RM.matches || !('IntersectionObserver' in window) ? 1 : 0;
    await (document.fonts && document.fonts.ready);
    this.ready = true;
    this.render();
    if (this.visible) this.play();
    fig.dataset.graphReady = '1';
  };
  P.fail = function (msg) {
    const p = document.createElement('p');
    p.className = 'readout graph__err';
    p.textContent = 'graph: ' + msg;
    this.fig.prepend(p);
  };

  /* slider that drives a "$name" parameter in model series */
  P.buildParam = function () {
    const pr = this.cfg.param, id = this.uid + '-p';
    const min = pr.min ?? 0, max = pr.max ?? 1, step = pr.step ?? (max - min) / 100;
    this.params[pr.name] = pr.value ?? min;
    const ctrl = document.createElement('div');
    ctrl.className = 'graph__ctrl';
    ctrl.innerHTML = `<label class="range" for="${id}"><span>${esc(pr.label || pr.name)}</span><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${this.params[pr.name]}"></label><p class="readout graph__val" aria-live="polite"></p>`;
    this.view.after(ctrl);
    const input = ctrl.querySelector('input'), val = ctrl.querySelector('.graph__val');
    const dec = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
    // the readout repeats the parameter's name only when the slider's own label is not on screen (a deck may hide it):
    // under a visible "defocus (waves)" it reads "0.40 waves", not "defocus 0.40 waves"
    const lab = ctrl.querySelector('.range > span');
    const labShown = () => !!lab && lab.getClientRects().length > 0 && getComputedStyle(lab).visibility !== 'hidden' && +getComputedStyle(lab).opacity > 0;
    const show = () => {
      const v = Number(input.value).toFixed(dec).replace('-', MINUS) + (unitOf(pr.label) ? ' ' + unitOf(pr.label) : '');
      const t = labShown() ? v : nameOf(pr.label || pr.name) + ' ' + v;
      if (val.textContent !== t) val.textContent = t;
    };
    this.showParam = show;
    input.addEventListener('input', () => {
      this.params[pr.name] = +input.value; show();
      if (!this.raf2) this.raf2 = requestAnimationFrame(() => { this.raf2 = 0; this.render() });
    });
    show();
  };

  /* ---------- series: from the config to points ---------- */
  P.paramSets = function () {
    const pr = this.cfg.param;
    if (!pr || !pr.name) return [this.params];
    const min = pr.min ?? 0, max = pr.max ?? 1;
    return [min, (min + max) / 2, max, this.params[pr.name]].map((v) => ({ ...this.params, [pr.name]: v }));
  };
  const argOf = (v, params) => (typeof v === 'string' && v[0] === '$' ? params[v.slice(1)] : v);
  const modelPts = (s, dom, log, params) => {
    const m = s.model, fn = MODELS[m.fn];
    if (!fn) { console.warn('graphs: unknown model', m.fn); return [] }
    const args = {}; for (const k in m.args || {}) args[k] = Array.isArray(m.args[k]) ? m.args[k].map((v) => argOf(v, params)) : argOf(m.args[k], params);
    const [x0, x1] = m.x || dom, n = m.n || 220, pts = [];
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), x = log ? x0 * Math.pow(x1 / x0, u) : x0 + (x1 - x0) * u;
      pts.push({ x, y: fn(x, args) });
    }
    return pts;
  };
  const dataPts = (s, xs) => {
    const x = s.x || xs || [], y = s.y || [], pts = [];
    const err = (i) => (Array.isArray(s.err) ? s.err[i] : s.err), xerr = (i) => (Array.isArray(s.xerr) ? s.xerr[i] : s.xerr);
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      const p = { x: x[i] == null ? NaN : +x[i], y: y[i] == null ? NaN : +y[i] };
      const e = err(i), ex = xerr(i);
      if (e != null && finite(+e)) p.e = +e;
      if (ex != null && finite(+ex)) p.ex = +ex;
      pts.push(p);
    }
    return pts;
  };

  /* ---------- layout, shared by the three chart kinds ---------- */
  P.layout = function (opts) {
    const view = this.view, cs = getComputedStyle(view);
    const fs = parseFloat(cs.fontSize) || 12, W = view.clientWidth, H = view.clientHeight;
    const mono = `${fs}px "Martian Mono", ui-monospace, monospace`, lab = Math.round(fs * 1.2), labFont = `${lab}px "Host Grotesk", ui-sans-serif, sans-serif`;
    return { fs, W, H, mono, lab, labFont, top: fs * 3.6, bottom: fs * 4.2, sw: Math.max(2, fs * .17), ...opts };
  };

  P.render = function () {
    const view = this.view;
    this.showParam?.();                   // the slider's label may have come into view (or gone) since the last render
    if (!view.clientWidth || !view.clientHeight) return;
    const L = this.layout();
    if (L.W < L.fs * 24 || L.H < L.fs * 14) return;
    this.L = L;
    const size = L.W + 'x' + L.H + '@' + L.fs;   // label spots are worked out again only when the size changes
    if (this.pinSize !== size) { this.pinSize = size; this.pins = new Map() }
    const svg = h('svg', { width: L.W, height: L.H, viewBox: `0 0 ${L.W} ${L.H}`, 'aria-hidden': 'true', focusable: 'false' });
    const old = view.querySelector('svg'); if (old) old.remove();
    view.prepend(svg);
    this.svg = svg;
    try {
      if (this.type === 'xy') this.drawXY(svg, L); else if (this.type === 'histogram') this.drawHist(svg, L); else this.drawHeat(svg, L);
    } catch (e) { console.error('graphs:', e); this.fail(e.message); return }
    this.fitLabels();
    this.setT(this.t);
    if (this.hoverPx) this.showAt(this.hoverPx[0], this.hoverPx[1]);
  };

  /* every label stays inside the figure; returns the label boxes that still overlap (empty when all is well) */
  P.fitLabels = function () {
    const L = this.L, boxes = [];
    this.svg.querySelectorAll('.g-labels text, .g-txt text').forEach((t) => {
      let b = t.getBBox();
      if (b.x + b.width > L.W - 1 && t.closest('.g-labels')) { t.setAttribute('x', +t.getAttribute('x') - (b.x + b.width - (L.W - 1))); b = t.getBBox() }
      if (b.x < 0) { t.setAttribute('x', +t.getAttribute('x') - b.x); b = t.getBBox() }
      boxes.push({ t, l: b.x, r: b.x + b.width, tp: b.y, bt: b.y + b.height });
    });
    this.labelIssues = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], c = boxes[j];
      if (a.l < c.r - .5 && a.r > c.l + .5 && a.tp < c.bt - .5 && a.bt > c.tp + .5) this.labelIssues.push([a.t.textContent, c.t.textContent]);
    }
    return this.labelIssues;
  };

  /* draw-in: a clip rectangle that opens from the left; labels fade in at the end */
  P.setT = function (t) {
    this.t = t;
    if (!this.reveal) return;
    const r = this.reveal;
    r.rect.setAttribute('width', Math.max(0, (r.w + r.pad * 2) * t));
    r.labels.style.opacity = clamp((t - .72) / .28, 0, 1);
  };
  P.play = function () {
    cancelAnimationFrame(this.raf);
    if (RM.matches) { this.setT(1); return }
    const t0 = performance.now(), D = 1400;
    this.setT(0);
    const f = (now) => { const k = Math.min(1, (now - t0) / D); this.setT(1 - Math.pow(1 - k, 3)); if (k < 1) this.raf = requestAnimationFrame(f) };
    this.raf = requestAnimationFrame(f);
  };

  /* chrome: scales, axes, ticks, grid, labels; returns the groups to draw into */
  P.frame = function (svg, L, o) {
    const { fs } = L, cfg = this.cfg;
    const xs = o.xdom, ys = o.ydom, xlog = cfg.x.scale === 'log', ylog = cfg.y.scale === 'log';
    // tick sets (y first: its label width sets the left margin)
    const nY = Math.max(2, Math.round((L.H - L.top - L.bottom) / (fs * 4.6)));
    const yt = ylog ? logTicks(ys[0], ys[1]) : linTicks(ys[0], ys[1], nY);
    const yfmt = (v) => this.tickText(v, yt.step, ylog);
    const widest = (arr, f) => Math.max(0, ...arr.map((v) => textW(f(v).replace(/<[^>]*>/g, ''), L.mono)));
    let left = widest(yt.major, yfmt) + fs * 1.7;
    let right = Math.max(fs * 2.2, o.right || 0);
    const xtGuess = (L.W - left - right);
    const nX = Math.max(2, Math.round(xtGuess / (fs * 9)));
    const xt = xlog ? logTicks(xs[0], xs[1]) : linTicks(xs[0], xs[1], nX);
    const xfmt = (v) => this.tickText(v, xt.step, xlog);
    let plotW = L.W - left - right, plotH = L.H - L.top - L.bottom;
    let ox = 0, oy = 0;
    if (o.equal) {   // equal data units on both axes (images of a field)
      const sc = Math.min(plotW / (xs[1] - xs[0]), plotH / (ys[1] - ys[0]));
      const w2 = sc * (xs[1] - xs[0]), h2 = sc * (ys[1] - ys[0]);
      ox = (plotW - w2) / 2; oy = (plotH - h2) / 2; plotW = w2; plotH = h2;
    }
    const x0 = left + ox, y0 = L.top + oy;
    const sx = mkScale(xlog, xs[0], xs[1], x0, x0 + plotW), sy = mkScale(ylog, ys[0], ys[1], y0 + plotH, y0);
    const g = { sx, sy, x0, y0, w: plotW, h: plotH, x1: x0 + plotW, y1: y0 + plotH };
    this.G = g;

    const defs = h('defs', null, svg);
    const pad = Math.ceil(fs * .6);
    const cp = h('clipPath', { id: this.uid + 'c' }, defs); h('rect', { x: x0 - pad, y: y0 - pad, width: plotW + pad * 2, height: plotH + pad * 2 }, cp);
    const cr = h('clipPath', { id: this.uid + 'r' }, defs);
    const rrect = h('rect', { x: x0 - pad, y: y0 - pad, width: 0, height: plotH + pad * 2 }, cr);

    const grid = h('g', { class: 'g-grid' }, svg);
    if (cfg.grid !== false && o.grid !== false) yt.major.forEach((v) => { const y = sy(v); if (y >= y0 - .5 && y <= g.y1 + .5) h('line', { x1: x0, x2: g.x1, y1: y, y2: y }, grid) });
    const bands = h('g', { class: 'g-bands' }, svg);
    const axes = h('g', { class: 'g-axis' }, svg);
    h('path', { d: `M${x0} ${y0 - 0}V${g.y1}H${g.x1}`, fill: 'none' }, axes);
    const tick = fs * .45, txt = h('g', { class: 'g-txt' }, svg);
    const tl = (parent, str, x, y, anchor) => {
      const t = h('text', { x, y, 'text-anchor': anchor }, parent);
      const m = /^10\^(-?\d+)$/.exec(str);
      if (m) { t.append('10'); const s = h('tspan', { dy: -fs * .45, 'font-size': fs * .72 }, t); s.textContent = m[1].replace('-', MINUS) } else t.textContent = str.replace('-', MINUS);
      return t;
    };
    yt.major.forEach((v) => { const y = sy(v); if (y < y0 - 1 || y > g.y1 + 1) return; h('line', { x1: x0 - tick, x2: x0, y1: y, y2: y }, axes); tl(txt, yfmt(v), x0 - tick - fs * .5, y + fs * .36, 'end') });
    yt.minor.forEach((v) => { const y = sy(v); if (y >= y0 && y <= g.y1) h('line', { x1: x0 - tick * .55, x2: x0, y1: y, y2: y }, axes) });
    xt.major.forEach((v) => { const x = sx(v); if (x < x0 - 1 || x > g.x1 + 1) return; h('line', { x1: x, x2: x, y1: g.y1, y2: g.y1 + tick }, axes); tl(txt, xfmt(v), x, g.y1 + tick + fs * 1.15, 'middle') });
    xt.minor.forEach((v) => { const x = sx(v); if (x >= x0 && x <= g.x1) h('line', { x1: x, x2: x, y1: g.y1, y2: g.y1 + tick * .55 }, axes) });
    // axis titles: x centred under the axis, y horizontal above it; both carry units
    for (const [k, lbl] of [['x', cfg.x.label], ['y', cfg.y.label]]) if (lbl && !/\([^)]*\)\s*$/.test(lbl) && !o.nounit) console.warn(`graphs: axis label "${lbl}" shows no unit; write "name (unit)", or "(–)" for a dimensionless quantity`);
    if (cfg.x.label) tl(txt, cfg.x.label, x0 + plotW / 2, L.H - fs * .6, 'middle');
    if (o.ylabel !== null && (cfg.y.label || o.ylabel)) tl(txt, o.ylabel || cfg.y.label, ox, fs * 1.1, 'start');

    this.reveal = { rect: rrect, w: plotW, pad };
    this.clipC = 'url(#' + this.uid + 'c)'; this.clipR = 'url(#' + this.uid + 'r)';
    const plot = h('g', { 'clip-path': this.clipC }, svg);
    const data = h('g', { 'clip-path': this.clipR }, plot);
    const marks = h('g', { class: 'g-marks' }, plot);
    const labels = h('g', { class: 'g-labels' }, svg);
    this.reveal.labels = labels;
    this.rects = []; this.cross = null;   // label boxes already placed
    return { ...g, svg, defs, bands, data, marks, labels, plot, txt, tl, xt, yt, fs, tick, pad };
  };
  P.tickText = function (v, step, log) {
    if (log) { const e = Math.round(Math.log10(v)); return e >= -3 && e <= 4 ? String(Number(v.toPrecision(3))) : '10^' + e }
    const d = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step) - 1e-9));
    return Math.abs(v) < step * 1e-6 ? '0' : v.toFixed(d);
  };

  /* label placement: boxes never overlap; a clashing label steps along `dir` until it is free */
  P.place = function (parent, str, x, y, o) {
    // a name label keeps the spot it first got at this size, so a slider redraw does not move the text around
    const pin = !o.mono && this.pins.get(str);
    if (pin) { x = pin.x; y = pin.y; o = { ...o, anchor: pin.anchor } }
    const L = this.L, fs = L.fs, size = o.mono ? fs : L.lab, font = o.mono ? L.mono : L.labFont;
    const w = textW(str, font), hgt = size * 1.25, dir = o.dir ?? -1;
    const box = (xx, yy) => { const a = o.anchor === 'end' ? xx - w : o.anchor === 'middle' ? xx - w / 2 : xx; return { l: a - 2, r: a + w + 2, t: yy - hgt * .8, b: yy + hgt * .25 } };
    const hit = (b) => this.rects.some((r) => b.l < r.r && b.r > r.l && b.t < r.b && b.b > r.t);
    let yy = y, b = box(x, yy), n = 0;
    if (!pin) while (hit(b) && n++ < 14) { yy += dir * hgt; b = box(x, yy) }
    if (!o.mono && !pin) this.pins.set(str, { x, y: yy, anchor: o.anchor || 'start' });
    this.rects.push(b);
    const t = h('text', { x, y: yy, 'text-anchor': o.anchor || 'start', class: o.mono ? 'g-readout' : 'g-lab', fill: o.fill || null, 'font-size': size }, parent);
    t.textContent = str;
    return { w, y: yy };
  };

  /* annotations: reference lines, bands and circles with a label */
  P.annotations = function (F, L) {
    const cfg = this.cfg, fs = L.fs;
    (cfg.annotations || []).forEach((a) => {
      const isX = a.axis === 'x', sc = isX ? F.sx : F.sy;
      const near = (v) => { const p = sc(v); return isX ? p >= F.x0 - 1 && p <= F.x1 + 1 : p >= F.y0 - 1 && p <= F.y1 + 1 };
      if (a.shape === 'circle') {
        const rx = Math.abs(F.sx(a.x + a.r) - F.sx(a.x)), ry = Math.abs(F.sy(a.y + a.r) - F.sy(a.y));
        h('ellipse', { class: 'g-ref', cx: F.sx(a.x), cy: F.sy(a.y), rx, ry }, F.plot);
        if (a.label) { const c = Math.SQRT1_2; this.place(F.labels, a.label, F.sx(a.x) + rx * c + 6, F.sy(a.y) - ry * c - 4, { fill: 'var(--ink-soft)' }) }
        return;
      }
      if (a.band) {
        const [v0, v1] = a.band, p0 = sc(clamp(Math.min(v0, v1), ...sc.d.slice().sort((p, q) => p - q))), p1 = sc(clamp(Math.max(v0, v1), ...sc.d.slice().sort((p, q) => p - q)));
        if (isX) h('rect', { class: 'g-band', x: Math.min(p0, p1), y: F.y0, width: Math.abs(p1 - p0), height: F.h }, F.bands);
        else h('rect', { class: 'g-band', x: F.x0, y: Math.min(p0, p1), width: F.w, height: Math.abs(p1 - p0) }, F.bands);
        [v0, v1].forEach((v) => { if (near(v)) { const p = sc(v); h('line', isX ? { class: 'g-edge', x1: p, x2: p, y1: F.y0, y2: F.y1 } : { class: 'g-edge', y1: p, y2: p, x1: F.x0, x2: F.x1 }, F.bands) } });
        if (a.label) {
          const mid = (p0 + p1) / 2;
          if (isX) {
            const bl = Math.min(p0, p1), bw = Math.abs(p1 - p0), tw = textW(a.label, L.labFont);
            if (bw > tw + 16) this.place(F.labels, a.label, bl + 8, F.y0 + L.lab * 1.3, { fill: 'var(--ink-soft)', dir: 1 });   // inside the band, top left
            else this.place(F.labels, a.label, clamp(mid, F.x0 + 4, F.x1 - 4), F.y0 - fs * .9, { anchor: 'middle', fill: 'var(--ink-soft)' });
          }
          else this.place(F.labels, a.label, F.x1 - 6, Math.min(p0, p1) + L.lab * 1.15, { anchor: 'end', fill: 'var(--ink-soft)', dir: 1 });
        }
        return;
      }
      if (a.value == null || !near(a.value)) return;
      const p = sc(a.value);
      h('line', isX ? { class: 'g-ref', x1: p, x2: p, y1: F.y0, y2: F.y1 } : { class: 'g-ref', y1: p, y2: p, x1: F.x0, x2: F.x1 }, F.plot);
      if (a.label) {
        if (isX) { const fit = p + 6 + textW(a.label, L.labFont) < F.x1 + F.fs * 2; this.place(F.labels, a.label, fit ? p + 6 : p - 6, F.y0 - fs * .9, { anchor: fit ? 'start' : 'end', fill: 'var(--ink-soft)' }) }
        else {   // beside the line, at the end with the fewest marks under the text
          const w = textW(a.label, L.labFont), c = [[F.x1 - 8, p - 6, true], [F.x0 + 8, p - 6, false], [F.x1 - 8, p + L.lab * 1.15, true], [F.x0 + 8, p + L.lab * 1.15, false]];
          if (a.at === 'left') c.unshift(c.splice(1, 1)[0]);
          let best = null;
          c.forEach((q) => { const sc = this.cross ? this.cross(q[2] ? q[0] - w : q[0], q[1], w, false, true) : 0; if (!best || sc < best.sc) best = { sc, q } });
          this.place(F.labels, a.label, best.q[0], best.q[1], { anchor: best.q[2] ? 'end' : 'start', fill: 'var(--ink-soft)', dir: 0 });
        }
      }
    });
  };

  /* ---------- marks ---------- */
  const markPath = (shape, x, y, r) => {
    switch (shape) {
      case 'square': return h('rect', { x: x - r * .88, y: y - r * .88, width: r * 1.76, height: r * 1.76 });
      case 'triangle': return h('path', { d: `M${x} ${y - r * 1.15}L${x + r * 1.1} ${y + r * .85}H${x - r * 1.1}Z` });
      case 'diamond': return h('path', { d: `M${x} ${y - r * 1.25}L${x + r * 1.25} ${y}L${x} ${y + r * 1.25}L${x - r * 1.25} ${y}Z` });
      case 'cross': return h('path', { d: `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`, class: 'is-stroke' });
      case 'plus': return h('path', { d: `M${x - r * 1.15} ${y}H${x + r * 1.15}M${x} ${y - r * 1.15}V${y + r * 1.15}`, class: 'is-stroke' });
      case 'ring': return h('circle', { cx: x, cy: y, r: r * .85, class: 'is-ring' });
      default: return h('circle', { cx: x, cy: y, r });
    }
  };
  const pathOf = (pts, sx, sy) => {
    let d = '', pen = false;
    for (const p of pts) {
      if (!finite(p.x) || !finite(p.y) || (sx.log && p.x <= 0) || (sy.log && p.y <= 0)) { pen = false; continue }
      d += (pen ? 'L' : 'M') + sx(p.x).toFixed(2) + ' ' + sy(p.y).toFixed(2); pen = true;
    }
    return d;
  };
  const interp = (pts, x) => {   // value of a sorted polyline at x, or NaN outside it
    let lo = 0, hi = pts.length - 1;
    if (!pts.length || x < pts[0].x || x > pts[hi].x) return NaN;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].x <= x) lo = m; else hi = m }
    const a = pts[lo], b = pts[hi]; return b.x === a.x ? a.y : a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
  };

  /* ---------- line, scatter, spectrum ---------- */
  P.drawXY = function (svg, L) {
    const cfg = this.cfg, fs = L.fs, xlog = cfg.x.scale === 'log', ylog = cfg.y.scale === 'log';
    const mode0 = cfg.type === 'scatter' ? 'points' : cfg.type === 'spectrum' ? 'area' : 'line';
    const defs = (cfg.series || []).map((s, i) => ({ s, i, mode: s.mode || (s.model ? 'line' : mode0), color: colour(s.color || PALETTE[i % PALETTE.length]) }));
    let li = 0, pi = 0;
    defs.forEach((d) => {   // dash by line index, marker by point index: the non-colour cue
      const lined = d.mode !== 'points';
      d.dash = d.s.dash === undefined ? (lined ? DASHES[li % DASHES.length] : null) : d.s.dash;
      d.mark = d.s.marker || MARKS[pi % MARKS.length];
      if (lined) li++; if (d.mode === 'points' || d.mode === 'both' || d.s.markers) pi++;
    });
    const usesParam = (cfg.param && cfg.param.name);
    // data series first, to find the domain
    const pos = (v) => !(xlog && v <= 0);
    const pass = (params) => {
      const out = defs.map((d) => (d.s.model ? null : dataPts(d.s, cfg.xs)));
      let xlo = Infinity, xhi = -Infinity;
      out.forEach((pts) => pts && pts.forEach((p) => { if (finite(p.x) && pos(p.x)) { xlo = Math.min(xlo, p.x - (p.ex || 0)); xhi = Math.max(xhi, p.x + (p.ex || 0)) } }));
      defs.forEach((d) => { if (d.s.model && d.s.model.x) { xlo = Math.min(xlo, d.s.model.x[0]); xhi = Math.max(xhi, d.s.model.x[1]) } });
      return { out, xlo, xhi };
    };
    const base = pass(this.params);
    let xlo = cfg.x.min ?? base.xlo, xhi = cfg.x.max ?? base.xhi;
    if (!finite(xlo)) { xlo = xlog ? 1 : 0; xhi = xlog ? 10 : 1 }
    let xdom;
    if (xlog) xdom = [cfg.x.min ?? Math.pow(10, Math.floor(Math.log10(xlo))), cfg.x.max ?? Math.pow(10, Math.ceil(Math.log10(xhi)))];
    else xdom = [cfg.x.min ?? niceDomain(xlo, xhi, 6)[0], cfg.x.max ?? niceDomain(xlo, xhi, 6)[1]];
    if (cfg.x.min == null && cfg.x.max == null && !xlog && cfg.type === 'spectrum') xdom = [xlo, xhi];
    const gen = (params) => defs.map((d, k) => (d.s.model ? modelPts(d.s, xdom, xlog, params) : base.out[k]));
    // y domain over every parameter value, so the axis holds still while a slider moves
    let ylo = Infinity, yhi = -Infinity;
    const sets = usesParam ? this.paramSets() : [this.params];
    sets.forEach((ps) => gen(ps).forEach((pts, k) => pts.forEach((p) => {
      if (!finite(p.y) || (ylog && p.y <= 0)) return;
      if (p.x < xdom[0] || p.x > xdom[1]) return;
      ylo = Math.min(ylo, p.y - (p.e || 0)); yhi = Math.max(yhi, p.y + (p.e || 0));
    })));
    if (!finite(ylo)) { ylo = 0; yhi = 1 }
    if (defs.some((d) => d.mode === 'area') && ylo > 0 && !ylog) ylo = 0;
    let ydom;
    if (ylog) ydom = [cfg.y.min ?? Math.pow(10, Math.floor(Math.log10(ylo))), cfg.y.max ?? Math.pow(10, Math.ceil(Math.log10(yhi)))];
    else { const nd = niceDomain(ylo, yhi * 1.0 + (cfg.type === 'spectrum' ? (yhi - ylo) * .12 : 0), 5); ydom = [cfg.y.min ?? nd[0], cfg.y.max ?? nd[1]] }
    const series = gen(this.params);

    // right margin: room for the series names at their line ends
    const lblOf = (d) => (d.s.label === false || d.s.label === '' ? null : (typeof d.s.label === 'string' ? d.s.label : d.s.name));
    const endLab = defs.filter((d) => lblOf(d) && !['peak'].includes(d.s.labelAt) && d.s.labelAt == null);
    const right = endLab.length ? Math.max(...endLab.map((d) => textW(lblOf(d), L.labFont))) + fs * 1.6 : 0;
    const F = this.frame(svg, L, { xdom, ydom, right });
    const { sx, sy } = F;
    this.series = defs.map((d, k) => ({ ...d, pts: series[k].filter((p) => finite(p.x)).sort((a, b) => a.x - b.x) }));

    // spectrum colouring
    const spec = cfg.spectrum && (cfg.type === 'spectrum' || cfg.spectrum);
    let strip;
    if (spec) strip = stripURL(Math.round(F.w), (u) => waveRGB(sx.inv(F.x0 + u * F.w)));

    // lines and areas
    this.series.forEach((d) => {
      if (d.mode === 'points') return;
      const dd = pathOf(d.pts, sx, sy);
      if (!dd) return;
      const g = h('g', { 'data-series': d.i }, F.data);
      const sw = d.s.width ? L.sw * d.s.width : L.sw;
      const dash = d.dash ? d.dash.split(' ').map((v) => (+v * sw / 2).toFixed(1)).join(' ') : null;
      if (d.mode === 'area') {
        const first = d.pts.find((p) => finite(p.y)), last = [...d.pts].reverse().find((p) => finite(p.y));
        const base0 = F.sy(ylog ? ydom[0] : Math.max(ydom[0], 0));
        const area = dd + `L${sx(last.x).toFixed(2)} ${base0}L${sx(first.x).toFixed(2)} ${base0}Z`;
        if (spec && /fill|both|true/.test(String(cfg.spectrum))) {
          const cp = h('clipPath', { id: `${this.uid}a${d.i}` }, F.defs); h('path', { d: area }, cp);
          h('image', { href: strip, x: F.x0, y: F.y0, width: F.w, height: F.h, preserveAspectRatio: 'none', 'clip-path': `url(#${this.uid}a${d.i})`, opacity: .62 }, g);
        } else h('path', { d: area, fill: d.color, 'fill-opacity': .16 }, g);
      }
      if (spec && /line|both|true/.test(String(cfg.spectrum))) {
        const mk = h('mask', { id: `${this.uid}m${d.i}`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: L.W, height: L.H }, F.defs);
        h('path', { d: dd, fill: 'none', stroke: '#fff', 'stroke-width': sw * 1.1, 'stroke-linejoin': 'round' }, mk);
        h('image', { href: strip, x: F.x0, y: F.y0, width: F.w, height: F.h, preserveAspectRatio: 'none', mask: `url(#${this.uid}m${d.i})` }, g);
        d.lineColor = null;
      } else h('path', { d: dd, fill: 'none', stroke: d.color, 'stroke-width': sw, 'stroke-dasharray': dash, 'stroke-linejoin': 'round', 'stroke-linecap': dash ? 'butt' : 'round' }, g);
      if (d.s.markers) d.pts.forEach((p, k) => { if (k % (d.s.markers === true ? 1 : d.s.markers) === 0 && finite(p.y) && finite(p.x)) { const m = markPath(d.mark, sx(p.x), sy(p.y), fs * .36); m.setAttribute('class', 'g-mk'); m.style.setProperty('--c', d.color); F.data.append(m) } });
    });
    // points with error bars
    this.series.forEach((d) => {
      if (d.mode !== 'points' && d.mode !== 'both') return;
      const g = h('g', { 'data-series': d.i, style: `--c:${d.color}` }, F.data), r = fs * .4, cap = fs * .32;
      d.pts.forEach((p) => {
        if (!finite(p.x) || !finite(p.y) || (xlog && p.x <= 0) || (ylog && p.y <= 0)) return;
        const px = sx(p.x), py = sy(p.y);
        if (p.e) { const a = sy(Math.max(p.y - p.e, ylog ? ydom[0] : -Infinity)), b = sy(p.y + p.e); h('path', { class: 'g-err', d: `M${px} ${a}V${b}M${px - cap} ${a}H${px + cap}M${px - cap} ${b}H${px + cap}` }, g) }
        if (p.ex) { const a = sx(p.x - p.ex), b = sx(p.x + p.ex); h('path', { class: 'g-err', d: `M${a} ${py}H${b}M${a} ${py - cap}V${py + cap}M${b} ${py - cap}V${py + cap}` }, g) }
        const m = markPath(d.mark, px, py, r); m.setAttribute('class', (m.getAttribute('class') || '') + ' g-mk'); g.append(m);
      });
    });

    const dense = [];
    // the first layout at a size fixes where the labels go, so they must stay clear of the curves over the
    // slider's whole range, not only where the slider is now
    const pr = this.cfg.param, sweep = usesParam && pr && !this.pins.size ? Array.from({ length: 9 }, (_, i) => ({ ...this.params, [pr.name]: (pr.min ?? 0) + ((pr.max ?? 1) - (pr.min ?? 0)) * i / 8 })) : [];
    const curves = this.series.concat(...sweep.map((ps) => gen(ps).map((pts, k) => ({ ...this.series[k], pts: pts.filter((p) => finite(p.x)).sort((a, b) => a.x - b.x) }))));
    curves.forEach((d) => {
      let prev = null;
      d.pts.forEach((p) => {
        if (!finite(p.x) || !finite(p.y) || (xlog && p.x <= 0) || (ylog && p.y <= 0)) { prev = null; return }
        const q = [sx(p.x), sy(p.y)];
        if (prev && d.mode !== 'points') { const n = Math.ceil(Math.hypot(q[0] - prev[0], q[1] - prev[1]) / 4); for (let k = 1; k < n; k++) dense.push([prev[0] + (q[0] - prev[0]) * k / n, prev[1] + (q[1] - prev[1]) * k / n]) }
        dense.push(q); prev = q;
        if (p.e) { dense.push([q[0], sy(p.y + p.e)], [q[0], sy(p.y - p.e)]) }
      });
    });
    const lines = [];   // reference lines are obstacles too
    (cfg.annotations || []).forEach((a) => {
      if (a.value == null || a.shape) return;
      if (a.axis === 'x') { const p = sx(a.value); for (let y = F.y0; y <= F.y1; y += 4) lines.push([p, y]) } else { const p = sy(a.value); for (let x = F.x0; x <= F.x1; x += 4) lines.push([x, p]) }
    });
    const crossings = (x, y, w, anchorEnd, own) => {
      const l = anchorEnd ? x - w : x, r = l + w, t = y - L.lab * .9, b = y + L.lab * .2;
      const inb = (q) => q[0] > l - 3 && q[0] < r + 3 && q[1] > t - 3 && q[1] < b + 3;
      let c = dense.filter(inb).length + (own ? 0 : lines.filter(inb).length);
      if (r > L.W - 2 || l < 2 || t < F.y0 - fs * 2 || b > F.y1 + fs * 2) c += 999;
      if (this.rects.some((q) => l < q.r && r > q.l && t < q.b && b > q.t)) c += 500;
      return c;
    };
    this.cross = crossings;
    this.annotations(F, L);

    // direct labels: line ends go in a column to the right of the plot, pushed apart; a series that ends
    // inside the plot (points, or labelAt) takes the free spot beside its point that crosses the fewest marks
    const ends = [], spots = [];
    this.series.forEach((d) => {
      const txt = lblOf(d); if (!txt) return;
      const valid = d.pts.filter((p) => finite(p.y) && finite(p.x) && p.x >= xdom[0] && p.x <= xdom[1] && !(ylog && p.y <= 0));
      if (!valid.length) return;
      const lastP = valid[valid.length - 1], colEnd = d.s.labelAt == null && (d.mode !== 'points' || sx(lastP.x) > F.x1 - (F.x1 - F.x0) * .08);
      if (colEnd) { const p = valid[valid.length - 1]; ends.push({ d, txt, x: sx(p.x) + fs * .8, y: sy(p.y) }); return }
      const p = d.s.labelAt === 'peak' ? valid.reduce((a, b) => (b.y > a.y ? b : a))
        : typeof d.s.labelAt === 'number' ? valid.reduce((a, b) => (Math.abs(b.x - d.s.labelAt) < Math.abs(a.x - d.s.labelAt) ? b : a)) : valid[valid.length - 1];
      // the same point on the curve at every slider value is a place the label may sit too
      const at = [[sx(p.x), sy(p.y)]];
      curves.forEach((c) => { if (c.i !== d.i || c === d) return; const q = c.pts.reduce((a, b) => (Math.abs(b.x - p.x) < Math.abs(a.x - p.x) ? b : a), c.pts[0]); if (q && finite(q.y)) at.push([sx(q.x), sy(q.y)]) });
      spots.push({ d, txt, at, w: textW(txt, L.labFont) });
    });
    const outs = ends.sort((a, b) => a.y - b.y), gap = L.lab * 1.5, lo = F.y0 + L.lab * .4, hi = F.y1 - L.lab * .5;
    // spread the end labels apart about where they want to be, keeping the whole stack inside the plot's height
    for (let pass = 0; pass < 80; pass++) {
      let moved = false;
      for (let i = 1; i < outs.length; i++) { const d = outs[i].y - outs[i - 1].y; if (d < gap - .01) { const k = (gap - d) / 2; outs[i - 1].y -= k; outs[i].y += k; moved = true } }
      if (outs.length) { const up = lo - outs[0].y; if (up > 0) { outs.forEach((o) => { o.y += up }); moved = true } const dn = outs[outs.length - 1].y - hi; if (dn > 0) { outs.forEach((o) => { o.y -= dn }); moved = true } }
      if (!moved) break;
    }
    ends.forEach((e) => {
      const pin = this.pins.get(e.txt); if (pin) e.y = pin.y; else this.pins.set(e.txt, { x: e.x, y: e.y, anchor: 'start' });
      const b = { l: e.x - 2, r: e.x + textW(e.txt, L.labFont) + 2, t: e.y - L.lab * .55, b: e.y + L.lab * .6 };
      this.rects.push(b);
      const t = h('text', { x: e.x, y: e.y + L.lab * .35, 'font-size': L.lab, class: 'g-lab', fill: e.d.color }, F.labels); t.textContent = e.txt;
    });
    spots.forEach((e) => {
      const g = fs * .9, cands = e.at.flatMap(([px, py]) => [
        [px + g, py + fs * 1.9, false], [px + g, py - fs * 1.1, false], [px - g, py + fs * 1.9, true], [px - g, py - fs * 1.1, true],
        [px + g, py + L.lab * .35, false], [px - g, py + L.lab * .35, true], [px, py - fs * 1.8, 'm'], [px, py + fs * 2.6, 'm']]);
      let best = null;
      cands.forEach((c) => { const w = e.w, x0 = c[2] === 'm' ? c[0] - w / 2 : c[2] ? c[0] - w : c[0]; const sc = crossings(x0, c[1], w, false); if (!best || sc < best.sc) best = { sc, c } });
      this.place(F.labels, e.txt, best.c[0], best.c[1], { fill: e.d.color, anchor: best.c[2] === 'm' ? 'middle' : best.c[2] ? 'end' : 'start', dir: 0 });
    });
    const pk = cfg.peaks;
    if (pk) this.series.forEach((d) => {
      if (d.mode === 'points' || (pk.series != null && pk.series !== d.i)) return;
      const ys = d.pts.map((p) => p.y).filter(finite), top = Math.max(...ys), min = (pk.min ?? .15) * top, found = [];
      for (let i = 1; i < d.pts.length - 1; i++) {
        const a = d.pts[i - 1].y, b = d.pts[i].y, c = d.pts[i + 1].y;
        if (b > a && b >= c && b >= min) { const den = a - 2 * b + c, off = den ? .5 * (a - c) / den : 0, dx = d.pts[i + 1].x - d.pts[i].x; found.push({ x: d.pts[i].x + off * dx, y: b }) }
      }
      const gap = (xdom[1] - xdom[0]) * .035, keep = [];
      found.sort((p, q) => q.y - p.y).forEach((p) => { if (!keep.some((k) => Math.abs(k.x - p.x) < gap)) keep.push(p) });
      keep.sort((p, q) => p.x - q.x).forEach((p) => {
        const unit = unitOf(cfg.x.label), str = Number(p.x.toFixed(pk.digits ?? 1)).toString() + (unit ? ' ' + unit : '');
        this.place(F.labels, str, sx(p.x), sy(p.y) - fs * .8, { anchor: 'middle', mono: true, fill: 'var(--ink-soft)' });
      });
    });
    this.F = F;
    this.hoverKind = 'xy';
    const nm = this.series.map((d) => d.s.name).filter(Boolean).join(', ');
    this.view.setAttribute('aria-label', cfg.alt || `${cfg.type} chart of ${nameOf(cfg.y.label) || 'value'} against ${nameOf(cfg.x.label) || 'x'}${nm ? ': ' + nm : ''}. Illustrative.`.replace(' Illustrative.', cfg.note ? '. ' + cfg.note : ''));
    this.initHover(F, L);
  };

  /* ---------- histogram ---------- */
  P.drawHist = function (svg, L) {
    const cfg = this.cfg, fs = L.fs, v = (cfg.values || []).filter(finite).sort((a, b) => a - b);
    let edges, counts;
    if (cfg.edges && cfg.counts) { edges = cfg.edges; counts = cfg.counts } else {
      const lo = cfg.x.min ?? v[0], hi = cfg.x.max ?? v[v.length - 1], nb = cfg.bins || Math.min(40, Math.max(8, Math.round(Math.sqrt(v.length))));
      const w = cfg.binWidth || niceStep((hi - lo) / nb), e0 = Math.floor(lo / w + 1e-9) * w, e1 = Math.ceil(hi / w - 1e-9) * w;
      edges = []; for (let e = e0; e <= e1 + w * 1e-6; e += w) edges.push(Math.abs(e) < w * 1e-9 ? 0 : +e.toPrecision(12));
      counts = new Array(edges.length - 1).fill(0);
      v.forEach((x) => { const k = Math.min(counts.length - 1, Math.max(0, Math.floor((x - e0) / w + 1e-9))); counts[k]++ });
    }
    const bw = edges[1] - edges[0], N = counts.reduce((a, b) => a + b, 0);
    const mean = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0, sd = v.length ? Math.sqrt(v.reduce((a, b) => a + (b - mean) * (b - mean), 0) / v.length) : 1;
    const xdom = [cfg.x.min ?? edges[0], cfg.x.max ?? edges[edges.length - 1]];
    const fitPts = cfg.fit === 'normal' || (cfg.fit && cfg.fit.type === 'normal')
      ? Array.from({ length: 160 }, (_, i) => { const x = xdom[0] + (xdom[1] - xdom[0]) * i / 159; return { x, y: N * bw * Math.exp(-.5 * Math.pow((x - mean) / sd, 2)) / (sd * Math.sqrt(2 * Math.PI)) } }) : null;
    const top = Math.max(...counts, ...(fitPts ? fitPts.map((p) => p.y) : [0]));
    const ydom = [cfg.y.min ?? 0, cfg.y.max ?? niceDomain(0, top * 1.1, 5)[1]];
    cfg.y = { ...cfg.y, label: cfg.y.label || 'count (–)' };
    const fitName = (cfg.fit && cfg.fit.name) || 'normal fit';
    const right = fitPts ? textW(fitName, L.labFont) + fs * 1.6 : 0;
    const F = this.frame(svg, L, { xdom, ydom, right });
    const { sx, sy } = F, color = colour(cfg.color || PALETTE[0]);
    const g = h('g', { class: 'g-bars', style: `--c:${color}` }, F.data);
    const bars = counts.map((c, i) => {
      const x = sx(edges[i]), x2 = sx(edges[i + 1]), y = sy(c);
      return h('rect', { x: x + .5, y, width: Math.max(0, x2 - x - 1), height: Math.max(0, F.y1 - y), class: 'g-bar' }, g);
    });
    this.annotations(F, L);
    this.series = [];
    if (fitPts) {
      const color2 = colour(PALETTE[1]);
      h('path', { d: pathOf(fitPts, sx, sy), fill: 'none', stroke: color2, 'stroke-width': L.sw, 'stroke-dasharray': `${L.sw * 4.5} ${L.sw * 2.5}`, 'stroke-linejoin': 'round' }, F.data);
      const last = fitPts[fitPts.length - 1];
      this.place(F.labels, fitName, sx(last.x) + fs * .8, sy(Math.max(last.y, 0)) + L.lab * .35, { fill: color2 });
    }
    if (cfg.stats !== false && v.length) {
      const u = unitOf(cfg.x.label), s = `n ${v.length} · mean ${sig(mean)}${u ? ' ' + u : ''} · sd ${sig(sd)}${u ? ' ' + u : ''}`;
      const t = h('text', { x: F.x1, y: fs * 1.1, 'text-anchor': 'end', class: 'g-txt-soft' }, F.txt); t.textContent = s;
    }
    this.hist = { edges, counts, bars };
    this.F = F; this.hoverKind = 'hist';
    this.view.setAttribute('aria-label', cfg.alt || `histogram of ${nameOf(cfg.x.label)}, ${v.length} values, mean ${sig(mean)}, standard deviation ${sig(sd)}.`);
    this.initHover(F, L);
  };

  /* ---------- heatmap / 2D field ---------- */
  P.drawHeat = function (svg, L) {
    const cfg = this.cfg, fs = L.fs, z = cfg.z || [], ny = z.length, nx = ny ? z[0].length : 0;
    if (!nx) throw new Error('heatmap has no z data');
    const ext = cfg.extent || [0, nx, 0, ny];
    const flat = z.flat().filter((q) => q != null && finite(q));
    let zmin = cfg.zmin ?? Math.min(...flat), zmax = cfg.zmax ?? Math.max(...flat);
    const cmap = cfg.cmap || 'violet';
    if (cmap === 'diverging' && cfg.zmin == null && cfg.zmax == null) { const m = Math.max(Math.abs(zmin), Math.abs(zmax)); zmin = -m; zmax = m }
    const zt = linTicks(zmin, zmax, 5), zl = cfg.zlabel || 'value (–)';
    const cbW = fs * 1.1, cbGap = fs * 1.4, zw = Math.max(...zt.major.map((q) => textW(this.tickText(q, zt.step, false), L.mono)));
    const right = cbGap + cbW + fs * .6 + zw + fs * .6;
    cfg.x = { ...cfg.x }; cfg.y = { ...cfg.y };
    const F = this.frame(svg, L, { xdom: [ext[0], ext[1]], ydom: [ext[2], ext[3]], right, equal: cfg.aspect !== 'fill', grid: false });
    const { sx, sy } = F, f = cmapFn(cmap);
    // the field as one image
    const cv = document.createElement('canvas'); cv.width = nx; cv.height = ny;
    const c = cv.getContext('2d'), im = c.createImageData(nx, ny), lower = cfg.origin === 'lower';
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = z[lower ? ny - 1 - j : j][i], k = (j * nx + i) * 4;
      if (q == null || !finite(q)) { im.data[k + 3] = 0; continue }
      const [r, g, b] = f((q - zmin) / (zmax - zmin || 1)); im.data.set([r, g, b, 255], k);
    }
    c.putImageData(im, 0, 0);
    const img = h('image', { href: cv.toDataURL(), x: F.x0, y: F.y0, width: F.w, height: F.h, preserveAspectRatio: 'none', class: cfg.smooth === false ? 'is-pixel' : null }, F.data);
    this.annotations(F, L);
    // colour bar
    const bx = F.x1 + cbGap, cb = h('g', { class: 'g-cbar' }, svg);
    const bar = document.createElement('canvas'); bar.width = 1; bar.height = 128;
    const bc = bar.getContext('2d'), bi = bc.createImageData(1, 128);
    for (let j = 0; j < 128; j++) bi.data.set([...f(1 - j / 127), 255], j * 4);
    bc.putImageData(bi, 0, 0);
    h('image', { href: bar.toDataURL(), x: bx, y: F.y0, width: cbW, height: F.h, preserveAspectRatio: 'none' }, cb);
    h('rect', { x: bx, y: F.y0, width: cbW, height: F.h, fill: 'none', class: 'g-axis-line' }, cb);
    const zs = mkScale(false, zmin, zmax, F.y1, F.y0);
    const ax = h('g', { class: 'g-axis' }, cb), tx = h('g', { class: 'g-txt' }, cb);
    zt.major.forEach((q) => { const y = zs(q); if (y < F.y0 - 1 || y > F.y1 + 1) return; h('line', { x1: bx + cbW, x2: bx + cbW + fs * .4, y1: y, y2: y }, ax); const t = h('text', { x: bx + cbW + fs * .9, y: y + fs * .36 }, tx); t.textContent = this.tickText(q, zt.step, false).replace('-', MINUS) });
    const zt0 = h('text', { x: Math.min(bx, L.W - textW(zl, L.mono)), y: fs * 1.1, 'text-anchor': 'start' }, tx); zt0.textContent = zl;
    this.heat = { z, nx, ny, ext, lower, zl, zmin, zmax };
    this.F = F; this.hoverKind = 'heat';
    this.view.setAttribute('aria-label', cfg.alt || `heat map of ${nameOf(zl)}, ranging from ${sig(zmin)} to ${sig(zmax)}${unitOf(zl) ? ' ' + unitOf(zl) : ''}`);
    this.initHover(F, L);
  };

  /* ---------- hover, focus, tooltip ---------- */
  P.initHover = function (F, L) {
    const hv = h('g', { class: 'g-hover', visibility: 'hidden' }, F.svg);
    this.hv = {
      g: hv, v: h('line', { y1: F.y0, y2: F.y1 }, hv), h: h('line', { x1: F.x0, x2: F.x1 }, hv),
      dots: this.series ? this.series.map(() => { const c = h('circle', { r: L.fs * .42, class: 'g-dot' }, hv); return c }) : []
    };
    if (this.hoverKind !== 'heat') this.hv.h.setAttribute('display', 'none');
    if (this.hoverKind === 'hist') this.hv.v.setAttribute('display', 'none');
  };
  P.bind = function () {
    const v = this.view, pos = (e) => { const r = v.getBoundingClientRect(); return [(e.clientX - r.left) * (this.L.W / r.width), (e.clientY - r.top) * (this.L.H / r.height)] };
    const move = (e) => { if (!this.F || this.t < .9) return; const [x, y] = pos(e); this.showAt(x, y) };
    v.addEventListener('pointermove', move);
    v.addEventListener('pointerdown', move);
    v.addEventListener('pointerleave', () => this.hide());
    v.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { this.hide(); v.blur(); e.preventDefault(); return }
      const F = this.F; if (!F || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      const cur = this.hoverPx || [F.x0 + F.w / 2, F.y0 + F.h / 2], dx = (e.shiftKey ? 6 : 1) * F.w / 80 * (e.key === 'ArrowLeft' ? -1 : 1);
      this.showAt(clamp(cur[0] + dx, F.x0, F.x1), cur[1]);
    });
    v.addEventListener('blur', () => this.hide());
    v.addEventListener('focus', () => { if (this.F && !this.hoverPx && matchMedia('(pointer:fine)').matches) { /* wait for a key or pointer */ } });
  };
  P.hide = function () { this.hoverPx = null; if (this.hv) this.hv.g.setAttribute('visibility', 'hidden'); this.tip.hidden = true };
  P.showAt = function (px, py) {
    const F = this.F, hv = this.hv, L = this.L;
    if (!F || !hv || px < F.x0 - 1 || px > F.x1 + 1 || py < F.y0 - L.fs * 2 || py > F.y1 + L.fs * 2) { this.hide(); return }
    px = clamp(px, F.x0, F.x1); py = clamp(py, F.y0, F.y1);
    this.hoverPx = [px, py];
    const cfg = this.cfg, ux = unitOf(cfg.x.label), uy = unitOf(cfg.y.label);
    const xn = nameOf(cfg.x.label), rows = [];
    let head = '', cx = px;
    if (this.hoverKind === 'xy') {
      const x = F.sx.inv(px);
      head = `${xn || 'x'} ${sig(x, 4)}${ux ? ' ' + ux : ''}`;
      this.series.forEach((d, k) => {
        const dot = hv.dots[k]; let y = NaN, e;
        if (d.mode === 'points') {
          let best = null; d.pts.forEach((p) => { if (finite(p.y) && finite(p.x) && (best === null || Math.abs(F.sx(p.x) - px) < Math.abs(F.sx(best.x) - px))) best = p });
          if (best) { y = best.y; e = best.e; dot.setAttribute('cx', F.sx(best.x)); dot.setAttribute('cy', F.sy(y)) }
        } else { y = interp(d.pts.filter((p) => finite(p.y)), x); if (finite(y)) { dot.setAttribute('cx', px); dot.setAttribute('cy', F.sy(y)) } }
        const ok = finite(y) && !(F.sy.log && y <= 0);
        dot.setAttribute('display', ok ? '' : 'none'); dot.style.setProperty('--c', d.color);
        if (ok && d.s.name) rows.push({ d, name: d.s.name, val: sig(y, 3) + (e ? ' ' + '±' + ' ' + sig(e, 2) : '') + (uy ? ' ' + uy : '') });
      });
      hv.v.setAttribute('x1', px); hv.v.setAttribute('x2', px);
    } else if (this.hoverKind === 'hist') {
      const { edges, counts, bars } = this.hist, x = F.sx.inv(px);
      const i = edges.findIndex((e, k) => x >= e && x < edges[k + 1]);
      bars.forEach((b, k) => b.classList.toggle('is-on', k === i));
      if (i < 0) { this.hide(); return }
      head = `${xn || 'x'} ${sig(edges[i], 3)} to ${sig(edges[i + 1], 3)}${ux ? ' ' + ux : ''}`;
      rows.push({ name: 'count', val: String(counts[i]) });
    } else {
      const { z, nx, ny, ext, lower, zl } = this.heat, x = F.sx.inv(px), y = F.sy.inv(py);
      const i = clamp(Math.floor((x - ext[0]) / (ext[1] - ext[0]) * nx), 0, nx - 1), j = clamp(Math.floor((ext[3] - y) / (ext[3] - ext[2]) * ny), 0, ny - 1);
      const q = z[lower ? ny - 1 - j : j][i];
      head = `${xn || 'x'} ${sig(x, 3)}${ux ? ' ' + ux : ''}`;
      const yl = nameOf(cfg.y.label) || 'y';
      rows.push({ name: yl, val: sig(y, 3) + (unitOf(cfg.y.label) ? ' ' + unitOf(cfg.y.label) : '') });
      rows.push({ name: nameOf(zl) || 'value', val: q == null ? '–' : sig(q, 3) + (unitOf(zl) ? ' ' + unitOf(zl) : '') });
      hv.v.setAttribute('x1', px); hv.v.setAttribute('x2', px); hv.h.setAttribute('y1', py); hv.h.setAttribute('y2', py);
    }
    hv.g.setAttribute('visibility', 'visible');
    // tooltip: a mono readout, flipped to the other side of the crosshair near the right edge
    const sw = (d) => {
      if (!d) return '';
      const sz = 14, m = d.mode === 'points' ? '' : `<path d="M0 7H${sz + 6}" stroke="${d.color}" stroke-width="2" ${d.dash ? `stroke-dasharray="${d.dash.split(' ').map((n) => n * 1).join(' ')}"` : ''}/>`;
      return `<svg class="graph__sw" width="22" height="14" viewBox="0 0 22 14" aria-hidden="true">${m}${d.mode === 'line' || d.mode === 'area' ? '' : `<g transform="translate(11 7)" fill="${d.color}" stroke="${d.color}">${markHTML(d.mark)}</g>`}</svg>`;
    };
    this.tip.innerHTML = `<b>${esc(head)}</b>` + rows.map((r) => `<span class="graph__row">${sw(r.d)}<i>${esc(r.name)}</i><em>${esc(r.val)}</em></span>`).join('');
    this.tip.hidden = false;
    const tw = this.tip.offsetWidth, flip = px + 16 + tw > L.W - 4;
    this.tip.style.left = Math.max(4, flip ? px - 16 - tw : px + 16) + 'px';
    this.tip.style.top = Math.max(4, F.y0 + 6) + 'px';
    if (this.hoverKind === 'heat') this.tip.style.top = Math.max(4, Math.min(py, F.y1 - this.tip.offsetHeight)) + 'px';
  };
  const markHTML = (m) => {
    switch (m) {
      case 'square': return '<rect x="-4" y="-4" width="8" height="8" stroke="none"/>';
      case 'triangle': return '<path d="M0 -5L5 4H-5Z" stroke="none"/>';
      case 'diamond': return '<path d="M0 -6L6 0L0 6L-6 0Z" stroke="none"/>';
      case 'cross': return '<path d="M-4 -4L4 4M4 -4L-4 4" fill="none" stroke-width="1.8"/>';
      case 'plus': return '<path d="M-5 0H5M0 -5V5" fill="none" stroke-width="1.8"/>';
      case 'ring': return '<circle r="3.6" fill="none" stroke-width="1.6"/>';
      default: return '<circle r="4" stroke="none"/>';
    }
  };

  /* ---------- start ---------- */
  function init(fig) {
    if (fig.__graph) return fig.__graph;
    const g = new Graph(fig); fig.__graph = g; g.start(); return g;
  }
  function initAll() { document.querySelectorAll('figure[data-graph]').forEach(init) }
  /* print and PDF: show every graph complete */
  addEventListener('beforeprint', () => all.forEach((g) => { cancelAnimationFrame(g.raf); g.ready && g.setT(1); g.hide && g.hide() }));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAll); else initAll();

  window.ApertureGraphs = { check: () => all.map((g) => ({ id: g.fig.closest('.slide')?.id, issues: g.labelIssues || [] })), model: (name, fn) => { MODELS[name] = fn }, init, PALETTE, DASHES, MARKS, CMAPS };
})();
