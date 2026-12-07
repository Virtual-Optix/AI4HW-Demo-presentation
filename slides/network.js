/* Aperture neural light: a small feed-forward network on the light side of a slide, synapses firing through it.
   Markup: <section class="slide slide--network" data-scene="rest" data-readout="… · simulated">
             <div class="network" aria-hidden="true"></div> … copy …
   Neurons sit in jittered layers; a firing neuron sends pulses along its synapses, and a neuron that gathers
   enough input fires in turn, so cascades run left to right. Colours stay in the light family: Blue Violet
   synapses, Sun Pink signal, a Rim Mint core. Runs only while its slide is in view; with reduced motion it
   draws one still frame. Load before deck.js. */
(() => {
  const boxes = [...document.querySelectorAll('.network')];
  if (!boxes.length) return;
  const RM = matchMedia('(prefers-reduced-motion: reduce)');
  const VIOLET = '120,110,200', PINK = '246,150,226', MINT = '200,255,230', BONE = '246,244,248';

  const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 };

  /* the network: fixed per slide, in unit coordinates */
  function build(seed) {
    const r = rng(seed), layers = [4, 6, 7, 7, 5, 3], nodes = [], edges = [];
    layers.forEach((count, li) => {
      const x = .08 + li / (layers.length - 1) * .84;
      for (let k = 0; k < count; k++) {
        const y = .5 + (k - (count - 1) / 2) / 8.2 + (r() - .5) * .06;
        nodes.push({ li, x: x + (r() - .5) * .05, y, ph: r() * 6.283, v: 0, pot: 0, rest: 0, out: [] });
      }
    });
    for (let li = 0; li < layers.length - 1; li++) {
      const a = nodes.filter(n => n.li === li), b = nodes.filter(n => n.li === li + 1);
      a.forEach(n => {
        b.forEach(m => { if (r() < .5) edges.push({ a: n, b: m, w: .55 + r() * .5, glow: 0 }) });
        if (!edges.some(e => e.a === n)) edges.push({ a: n, b: b[Math.floor(r() * b.length)], w: .8, glow: 0 });
      });
      b.forEach(m => { if (!edges.some(e => e.b === m)) edges.push({ a: a[Math.floor(r() * a.length)], b: m, w: .8, glow: 0 }) });
    }
    edges.forEach(e => e.a.out.push(e));
    return { nodes, edges, pulses: [], last: layers.length - 1, r };
  }

  const nets = boxes.map((box, i) => {
    const cv = document.createElement('canvas'); box.append(cv);
    const net = Object.assign(build(1009 + i * 7919), { box, cv, ctx: cv.getContext('2d'), w: 0, h: 0, t: 0, on: false, raf: 0, prev: 0 });
    new ResizeObserver(() => { size(net); if (!net.on || RM.matches) draw(net) }).observe(box);
    new IntersectionObserver(([en]) => {
      const was = net.on; net.on = en.isIntersecting;
      if (net.on && !was) { burst(net); if (RM.matches) still(net); else if (!net.raf) { net.prev = performance.now(); net.raf = requestAnimationFrame(f => loop(net, f)) } }
    }, { threshold: .15 }).observe(box.closest('.slide') || box);
    return net;
  });

  function size(net, w, h) {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    net.w = w || net.box.clientWidth; net.h = h || net.box.clientHeight;
    net.cv.width = Math.round(net.w * dpr); net.cv.height = Math.round(net.h * dpr);
    net.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* ---------- the simulation ---------- */
  function fire(net, n) {
    if (n.rest > 0) return;
    n.v = 1; n.pot = 0; n.rest = .45;
    n.out.forEach(e => { if (net.r() < .72) net.pulses.push({ e, t: 0, dur: .55 + net.r() * .5 }) });
  }
  function burst(net) { net.nodes.forEach(n => { n.rest = 0; if (n.li === 0) fire(net, n) }) }

  function step(net, dt) {
    net.t += dt;
    const k = Math.exp(-dt * 2.6);
    net.nodes.forEach(n => {
      n.v *= k; n.pot *= Math.exp(-dt * .7); n.rest = Math.max(0, n.rest - dt);
      if (n.li === 0 && net.r() < dt * .28) fire(net, n);           // the senses: spontaneous input
      else if (net.r() < dt * .025) fire(net, n);                     // and now and then a stray spike
    });
    net.edges.forEach(e => { e.glow *= k });
    const landed = [];
    net.pulses = net.pulses.filter(p => {
      p.t += dt / p.dur; p.e.glow = Math.max(p.e.glow, .5);
      if (p.t < 1) return true;
      landed.push(p); return false;
    });
    landed.forEach(p => {                                               // after the filter, so the pulses a firing neuron sends are kept
      const m = p.e.b; m.pot += p.e.w; m.v = Math.max(m.v, .25);
      if (m.pot >= 1) fire(net, m);
    });
    if (net.pulses.length > 160) net.pulses.splice(0, net.pulses.length - 160);
  }

  /* ---------- drawing: additive light on a transparent canvas ---------- */
  function pos(net, n) {
    const m = Math.min(net.w, net.h) * .012;
    return [n.x * net.w + Math.sin(net.t * .23 + n.ph) * m, n.y * net.h + Math.cos(net.t * .19 + n.ph * 1.3) * m];
  }
  function glow(c, x, y, r, rgb, a) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); g.addColorStop(1, 'rgba(' + rgb + ',0)');
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, 6.283); c.fill();
  }
  function draw(net) {
    const c = net.ctx, s = Math.min(net.w, net.h) / 700;
    if (!net.w || !net.h) return;
    c.clearRect(0, 0, net.w, net.h);
    c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
    const P = new Map(net.nodes.map(n => [n, pos(net, n)]));
    // synapses
    net.edges.forEach(e => {
      const [x1, y1] = P.get(e.a), [x2, y2] = P.get(e.b);
      c.strokeStyle = 'rgba(' + VIOLET + ',' + (.16 + e.glow * .3) + ')'; c.lineWidth = 1;
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
    });
    // signals: a fading pink trail and a bright head
    net.pulses.forEach(p => {
      const [x1, y1] = P.get(p.e.a), [x2, y2] = P.get(p.e.b), t = Math.min(p.t, 1), t0 = Math.max(0, t - .3);
      const hx = x1 + (x2 - x1) * t, hy = y1 + (y2 - y1) * t, tx = x1 + (x2 - x1) * t0, ty = y1 + (y2 - y1) * t0;
      const g = c.createLinearGradient(tx, ty, hx, hy);
      g.addColorStop(0, 'rgba(' + PINK + ',0)'); g.addColorStop(1, 'rgba(' + PINK + ',.75)');
      c.strokeStyle = g; c.lineWidth = 1.8 * s + .4; c.beginPath(); c.moveTo(tx, ty); c.lineTo(hx, hy); c.stroke();
      glow(c, hx, hy, 9 * s + 3, PINK, .55);
      glow(c, hx, hy, 2.6 * s + 1, MINT, .95);
    });
    // neurons
    net.nodes.forEach(n => {
      const [x, y] = P.get(n), big = n.li === net.last ? 1.35 : 1;
      if (n.v > .02) { glow(c, x, y, (10 + 26 * n.v) * s * big, PINK, .5 * n.v); glow(c, x, y, (4 + 6 * n.v) * s * big, MINT, .9 * n.v) }
      c.fillStyle = 'rgba(' + BONE + ',' + (.32 + .5 * n.v) + ')';
      c.beginPath(); c.arc(x, y, (2.4 + 1.4 * n.v) * s * big + .6, 0, 6.283); c.fill();
    });
    c.globalCompositeOperation = 'source-over';
  }

  function loop(net, now) {
    net.raf = 0;
    if (!net.on || RM.matches) return;
    let dt = Math.min(.25, (now - net.prev) / 1000); net.prev = now;   // real time, even on a slow frame rate
    if (!document.hidden) { for (; dt > 1e-4; dt -= 1 / 30) step(net, Math.min(dt, 1 / 30)); draw(net) }
    net.raf = requestAnimationFrame(f => loop(net, f));
  }

  /* one still frame: a couple of seconds into a cascade, signals in flight */
  function still(net) {
    net.r = rng(424242); net.t = 0; net.pulses = [];
    net.nodes.forEach(n => { n.v = n.pot = n.rest = 0 }); net.edges.forEach(e => { e.glow = 0 });
    burst(net); for (let i = 0; i < 70; i++) step(net, 1 / 60);
    burst(net); for (let i = 0; i < 40; i++) step(net, 1 / 60);
    draw(net);
  }

  RM.addEventListener('change', () => nets.forEach(net => { if (net.on) { if (RM.matches) still(net); else if (!net.raf) { net.prev = performance.now(); net.raf = requestAnimationFrame(f => loop(net, f)) } } }));
  /* print and PDF: a still at the printed size (the slide is 1920 × 1080 there) */
  addEventListener('beforeprint', () => nets.forEach(net => { const r = net.box.getBoundingClientRect(), sl = net.box.closest('.slide'); const f = sl ? 1920 / sl.clientWidth : 1; size(net, r.width * f, 1080 * r.height / (sl ? sl.clientHeight : r.height)); still(net) }));
  addEventListener('afterprint', () => nets.forEach(net => { size(net); draw(net) }));
})();
