/* Aperture deck: one slide per viewport, navigated by keyboard, click, touch and clicker.
   The light engine (../assets/optics.js) follows the scroll position, so moving between
   slides morphs the light. Load this after optics.js. */
(() => {
  const slides = [...document.querySelectorAll('.slide')];
  if (!slides.length) return;
  const n = slides.length, RM = matchMedia('(prefers-reduced-motion: reduce)'), FINE = matchMedia('(pointer: fine)');
  const count = document.querySelector('[data-count]'), status = document.querySelector('[data-status]');
  const prog = document.querySelector('.deck-progress'), prev = document.querySelector('[data-go=prev]'), next = document.querySelector('[data-go=next]');
  const pad = i => String(i).padStart(2, '0');
  slides.forEach((s, i) => { if (!s.id) s.id = 's' + (i + 1); s.setAttribute('aria-roledescription', 'slide') });

  /* which slide holds the middle of the viewport */
  const here = () => { const y = scrollY + innerHeight * .5; let i = 0; slides.forEach((s, k) => { if (s.offsetTop <= y) i = k }); return i };
  let cur = -1, target = 0, moving = 0;

  function go(i) {
    i = Math.max(0, Math.min(n - 1, i)); target = i; moving = performance.now();
    scrollTo({ top: slides[i].offsetTop, behavior: RM.matches ? 'instant' : 'smooth' });
  }
  const base = () => performance.now() - moving < 900 ? target : here();
  const step = d => go(base() + d);

  function update() {
    const i = here(); if (i === cur) return; cur = i;
    slides.forEach((s, k) => s.classList.toggle('is-here', k === i));   // the slide in view: divider art moves on arrival
    if (count) count.textContent = pad(i + 1) + ' / ' + pad(n);
    if (status) status.textContent = 'Slide ' + (i + 1) + ' of ' + n;
    if (prog) prog.style.setProperty('--p', (i + 1) / n);
    if (prev) prev.disabled = i === 0;
    if (next) next.disabled = i === n - 1;
    history.replaceState(null, '', location.pathname + '#' + slides[i].id);
  }
  let tick = 0;
  addEventListener('scroll', () => { if (!tick) tick = requestAnimationFrame(() => { tick = 0; update() }) }, { passive: true });
  addEventListener('resize', () => { if (performance.now() - moving > 900) scrollTo({ top: slides[Math.max(0, cur)].offsetTop, behavior: 'instant' }) });

  /* keyboard and presentation clickers (which send PageDown / PageUp / arrows) */
  const typing = el => el.closest('input, textarea, select, [contenteditable=""], [contenteditable=true], dialog[open]');
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
    // an element marked data-own-keys (the assembly slide) keeps ← / → while focus is inside it; Esc hands them back
    if (e.target.closest('[data-own-keys]') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
    const onControl = e.target.closest('button, a, summary');
    let d = 0;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': case 'n': d = 1; break;
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'p': d = -1; break;
      case ' ': if (onControl) return; d = e.shiftKey ? -1 : 1; break;
      case 'Home': e.preventDefault(); go(0); return;
      case 'End': e.preventDefault(); go(n - 1); return;
      case 'f': if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); return;
      default: return;
    }
    e.preventDefault(); step(d);
  });
  prev && prev.addEventListener('click', () => step(-1));
  next && next.addEventListener('click', () => step(1));

  /* click on the slide itself (not on a control, demo, code or figure) moves on; shift-click goes back */
  const live = 'a, button, input, label, select, textarea, summary, .panel, pre, table, figure, dialog, [data-stay]';
  document.querySelector('main').addEventListener('click', e => {
    if (!FINE.matches || e.target.closest(live) || String(getSelection()).length) return;
    step(e.shiftKey ? -1 : 1);
  });

  /* touch: vertical swipes scroll and snap natively; a horizontal swipe turns the slide */
  let tx = 0, ty = 0;
  addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY }, { passive: true });
  addEventListener('touchend', e => {
    if (e.target.closest('input, .panel, .graph__view, .cloud, dialog')) return;
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) step(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* while presenting, the controls and cursor step aside after a few still seconds */
  let idle = 0;
  const wake = () => { document.body.classList.remove('is-idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('is-idle'), 2600) };
  addEventListener('pointermove', wake, { passive: true }); wake();

  /* deep links: #<slide id> or ?at=<slide id> (the engine centres ?at= links itself) */
  const open = () => {
    const id = new URLSearchParams(location.search).get('at') || decodeURIComponent(location.hash.slice(1));
    const el = id && document.getElementById(id), s = el && el.closest('.slide');
    if (s) { history.scrollRestoration = 'manual'; scrollTo({ top: s.offsetTop, behavior: 'instant' }) }
    update();
  };
  open(); addEventListener('load', () => { open(); setTimeout(open, 500) });   // after the engine's own ?at= centring, so a tall phone slide opens at its top
  addEventListener('hashchange', open);

  /* print and PDF: each slide gets a still of its own light, rendered at 1920 × 1080 */
  function stills(all) {
    const L = window.OpticsLight; if (!L) return;
    const todo = all ? slides.filter(s => !s.querySelector(':scope > .print-light')) : slides.filter(s => !s.querySelector(':scope > .print-light')).slice(0, 1);
    if (!todo.length) return;
    L.snapshot(todo, 1920, 1080).forEach((src, i) => {
      if (!src) return;
      const im = new Image(); im.className = 'print-light'; im.alt = ''; im.decoding = 'sync'; im.src = src; todo[i].append(im);
    });
  }
  addEventListener('beforeprint', () => stills(true));
  /* render them ahead of time, one per idle moment, so the print dialog opens with them ready */
  const idleCb = window.requestIdleCallback || (f => setTimeout(f, 200));
  const pre = () => idleCb(() => { stills(false); if (slides.some(s => !s.querySelector(':scope > .print-light'))) pre() }, { timeout: 2000 });
  addEventListener('load', () => setTimeout(pre, 2500));
})();
