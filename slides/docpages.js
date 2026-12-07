/* Manual pages: click (or Enter on) a page to see it large. The x, Esc, a click beside the page,
   or moving on (scroll, swipe, the next-slide keys) puts it away; the next-slide keys then also move on. */
(() => {
  const pages = [...document.querySelectorAll('.docpages img')];
  if (!pages.length) return;

  const dlg = document.createElement('dialog');
  dlg.className = 'pageview';
  dlg.setAttribute('aria-label', 'Manual page');
  dlg.innerHTML = '<button type="button" class="pageview__x" aria-label="Close"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg></button><figure class="pageview__fig"><img alt=""><figcaption class="readout"></figcaption></figure>';
  document.body.append(dlg);
  const big = dlg.querySelector('img'), cap = dlg.querySelector('figcaption'), x = dlg.querySelector('.pageview__x');

  const open = (img) => {
    big.src = img.currentSrc || img.src; big.alt = img.alt; cap.textContent = img.alt;
    dlg.showModal(); x.focus({ preventScroll: true });
  };
  const close = () => { if (dlg.open) dlg.close() };

  pages.forEach((img) => {
    img.tabIndex = 0; img.setAttribute('role', 'button'); img.setAttribute('aria-label', 'Enlarge page: ' + img.alt);
    img.addEventListener('click', () => open(img));
    img.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(img) } });
  });

  x.addEventListener('click', close);
  dlg.addEventListener('click', (e) => { if (e.target !== big) close() });   // anywhere beside the page itself
  addEventListener('wheel', close, { passive: true });
  addEventListener('touchmove', close, { passive: true });
  // moving on: close first (capture), then the deck's own key handler takes the same key and changes slide
  const nav = new Set(['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp', 'Home', 'End', 'n', 'p']);
  addEventListener('keydown', (e) => { if (dlg.open && nav.has(e.key)) close() }, true);
  addEventListener('hashchange', close);
})();
