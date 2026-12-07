/* Aperture decks: interactive assembly procedure slides.
   Markup: see the ASSEMBLY slides in template.html and README.md. Load after the step sidecar(s)
   (assemblies/<slug>.steps.js, written by export_web.py --deck) and before or after deck.js.

   Each .assembly[data-assembly] gets:
   - the step text in the copy column, from the sidecar (so it is there before the 3D view loads, and in print);
   - a lazy iframe of assemblies/<slug>.html?theme=aperture#ui=none, loaded when the slide comes near and
     put to sleep (no rendering) whenever the slide is not in view, so only the visible viewer runs;
   - step buttons, previous / next, play / pause / replay and "Back to guided view", all talking to the viewer
     through postMessage (the viewer's "parent API").
   Keys: while focus is inside the assembly (its buttons or the 3D view), ← / → change the assembly step and
   Space plays; Esc hands the keys back to the deck. PageDown / PageUp (presentation clickers) always change slides. */
(() => {
  const RM = matchMedia('(prefers-reduced-motion: reduce)');
  const COARSE = matchMedia('(pointer: coarse)');
  const DATA = window.ApertureAssembly || {};
  const pad = (n) => String(n).padStart(2, '0');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const icon = (d) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
  const all = [], waiting = [];
  let loading = null;

  /* "all" | "4" | "3-6" | "0,4,18" -> the step numbers this slide offers */
  function parseSteps(spec, last) {
    if (!spec || spec === 'all') return Array.from({ length: last + 1 }, (_, i) => i);
    const out = [];
    for (const part of spec.split(',')) {
      const [a, b] = part.split('-').map((x) => parseInt(x, 10));
      for (let k = a; k <= (isNaN(b) ? a : b); k++) if (k >= 0 && k <= last) out.push(k);
    }
    return out;
  }

  function setup(root) {
    const slug = root.dataset.assembly, D = DATA[slug];
    const view = root.querySelector('.assembly__view'), stage = root.querySelector('.assembly__stage');
    const copy = root.querySelector('.assembly__copy');
    if (!D || !view || !stage || !copy) { console.warn('assembly: no step data or markup for', slug); return; }
    const N = D.nsteps, LAST = N + 1;
    const steps = parseSteps(root.dataset.steps, LAST);
    const src = root.dataset.src || `assemblies/${D.src}`;
    const hl = root.dataset.highlight ? `&hl=${encodeURIComponent(root.dataset.highlight)}` : '';
    const autoplay = root.dataset.autoplay !== 'false';
    const A = { root, D, steps, n: steps.includes(+root.dataset.step) ? +root.dataset.step : steps[0],
                frame: null, ready: false, awake: false, visited: false, state: {} };
    root.setAttribute('data-own-keys', '');

    /* copy column: detail + (when the slide offers more than one step) the step strip */
    const detail = document.createElement('div');
    detail.className = 'assembly__detail';
    detail.setAttribute('aria-live', 'polite');
    copy.append(detail);
    let strip = null;
    if (steps.length > 1) {
      strip = document.createElement('div');
      strip.className = 'assembly__strip';
      strip.setAttribute('role', 'group');
      strip.setAttribute('aria-label', 'Assembly steps');
      strip.innerHTML = steps.map((n) => {
        const t = n === 0 ? 'parts' : n === LAST ? 'done' : pad(n);
        const name = n === 0 ? 'Overview and parts' : n === LAST ? 'Finished assembly' : `Step ${n} of ${N}: ${D.sections[n].title}`;
        return `<button type="button" data-n="${n}" aria-label="${esc(name)}" title="${esc(name)}">${t}</button>`;
      }).join('');
      copy.append(strip);
      strip.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) go(+b.dataset.n, true) });
    }

    /* view chrome */
    const status = document.createElement('p');
    status.className = 'assembly__status readout';
    stage.append(status);
    const ctrl = document.createElement('div');
    ctrl.className = 'assembly__ctrl';
    const multi = steps.length > 1;
    ctrl.innerHTML =
      (multi ? `<button class="rnd" type="button" data-act="prev" aria-label="Previous assembly step">${icon('M10 3 5 8l5 5')}</button>` : '') +
      `<button class="pill" type="button" data-act="play">Play</button>` +
      (multi ? `<button class="rnd" type="button" data-act="next" aria-label="Next assembly step">${icon('m6 3 5 5-5 5')}</button>` : '') +
      `<span class="sp"></span>` +
      `<button class="pill pill--ghost" type="button" data-act="touch" aria-pressed="false">Move the model</button>` +
      `<button class="pill pill--ghost" type="button" data-act="guided" hidden>Back to guided view</button>`;
    const cap = document.createElement('figcaption');
    cap.className = 'assembly__cap';
    cap.innerHTML = `<p data-caption></p><p class="readout" data-hint></p>`;
    stage.after(ctrl);
    ctrl.after(cap);
    const B = (a) => ctrl.querySelector(`[data-act=${a}]`);
    const caption = cap.querySelector('[data-caption]'), hint = cap.querySelector('[data-hint]');
    // each phrase stays on one line; the line may only break after a "·", and a "·" that ends a line is hidden
    const phrases = COARSE.matches ? ['move the model, then drag to turn', 'pinch to zoom', 'two fingers to pan']
      : ['drag to turn', 'scroll to zoom', 'right-drag to pan', '← → step once focused'];
    hint.innerHTML = phrases.map((p) => `<span style="white-space:nowrap">${esc(p)}</span>`)
      .join('<span>\u00a0<span data-sep>·</span> </span>');
    const seps = () => hint.querySelectorAll('[data-sep]').forEach((s) => {
      const a = s.parentNode.previousElementSibling, b = s.parentNode.nextElementSibling;
      s.style.visibility = b && a && b.offsetTop > a.offsetTop + 2 ? 'hidden' : '';
    });
    new ResizeObserver(seps).observe(hint);
    document.fonts?.ready.then(seps);

    ctrl.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const act = b.dataset.act;
      if (act === 'prev') move(-1);
      else if (act === 'next') move(1);
      else if (act === 'play') {
        if (!A.ready) return;
        send(A.state.playing ? { viewer: 'pause' } : A.state.ended ? { viewer: 'replay' } : { viewer: 'play' });
      } else if (act === 'guided') send({ viewer: 'guided' });
      else if (act === 'touch') {
        const on = !stage.classList.contains('is-touch');
        stage.classList.toggle('is-touch', on);
        b.setAttribute('aria-pressed', on);
        b.textContent = on ? 'Done' : 'Move the model';
      }
    });

    /* the iframe and its poster */
    let poster = stage.querySelector('.assembly__poster');
    if (!poster) {                       // no poster file: the last shown frame becomes the print still
      poster = new Image(); poster.className = 'assembly__poster'; poster.alt = ''; stage.append(poster);
    }
    const frame = document.createElement('iframe');
    frame.title = `3D assembly view: ${D.name.replace(/_/g, ' ')}. Drag to turn, scroll to zoom.`;
    frame.setAttribute('allow', 'fullscreen');
    stage.prepend(frame);
    A.frame = frame;

    function send(msg) { if (A.ready) frame.contentWindow.postMessage(msg, '*'); }
    function load(now) {
      if (frame.src) return;
      if (!now && loading) { if (!waiting.includes(A)) waiting.push(A); return; }   // one at a time; the visible one first
      loading = A;
      status.textContent = 'loading the 3D model';
      frame.src = `${src}?theme=aperture${hl}#ui=none&step=${A.n}${RM.matches ? '&end=1' : ''}`;
      A.timer = setTimeout(() => { if (!A.ready) status.textContent = '3D view not loaded: it needs an internet connection the first time (three.js)'; }, 25000);
    }

    function render(n) {
      const s = D.sections[n];
      let h;
      // one wrapping rule for every row: the name and its size never break, nor does the order code; a row that does not
      // fit puts the whole code on the second line ("screw M6 × 10 mm / (SH6MS10)"). One outer span: the row is a grid
      const nw = (x) => `<span style="white-space:nowrap">${esc(x)}</span>`;
      const glue = (d) => { const m = d.match(/^(.*\S)\s+(\([^()]*\))$/); return `<span>${m ? `${nw(m[1])} ${nw(m[2])}` : nw(d)}</span>` };
      const parts = `<ul class="assembly__parts">${D.items.map((t) => { const m = t.match(/^(\S+)\s+(.*)$/); return `<li><b>${esc(m ? m[1] : '')}</b>${glue(m ? m[2] : t)}</li>` }).join('')}</ul>`;
      if (n === 0) {
        h = `<p class="readout">${N} steps · ${D.items.length} parts</p>` +
            `<h3 class="h3">What goes in</h3>` + parts;
      } else if (n === LAST) {
        h = `<p class="readout">finished · ${N} steps · ${D.items.length} parts</p><h3 class="h3">Put together, not yet aligned</h3>` +
            `<p class="body">The teal line is the design light path.</p>` + parts;
      } else {
        const p = D.plan_steps[n - 1], dur = D.durations?.[n - 1];
        h = `<p class="readout">step ${pad(n)} of ${N}${s.bench ? ' · on the bench' : ''}${dur ? ` · ${dur} s` : ''}</p>` +
            `<h3 class="h3">${esc(p.title)}</h3>` + (p.why ? `<p class="body">${esc(p.why)}</p>` : '') +
            `<ol class="assembly__acts">${p.actions.map((a) => `<li>${esc(a)}</li>`).join('')}</ol>`;
      }
      detail.innerHTML = h;
      strip?.querySelectorAll('button').forEach((b) => {
        if (+b.dataset.n === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      });
      const i = steps.indexOf(n);
      if (B('prev')) B('prev').disabled = i <= 0;
      if (B('next')) B('next').disabled = i >= steps.length - 1;
    }

    function go(n, play) {
      A.n = n; render(n);
      send({ viewer: 'step', n, play: play && !RM.matches });
    }
    function move(d) {
      const i = steps.indexOf(A.n) + d;
      if (i >= 0 && i < steps.length) go(steps[i], true);
    }
    A.go = go; A.move = move; A.send = send; A.load = load;

    /* messages from this viewer */
    A.onMessage = (d) => {
      if (d.viewer === 'ready') {
        A.ready = true; clearTimeout(A.timer); status.textContent = '';
        frameOpening(A);
        if (loading === A) { loading = null; const nx = waiting.shift(); nx?.load(); }
        if (!A.awake) send({ viewer: 'sleep' });
        else arrive();
      } else if (d.viewer === 'state') {
        A.state = d;
        if (A.reveal && d.n === A.n) { A.reveal = false; setTimeout(() => root.classList.add('is-live'), 60); }   // poster gives way once the step is drawn
        caption.textContent = d.caption || '';
        const pb = B('play');
        pb.textContent = d.playing ? 'Pause' : d.ended ? 'Replay' : 'Play';
        B('guided').hidden = d.guided;
        if (d.n !== A.n && steps.includes(d.n)) { A.n = d.n; render(d.n); }   // stepped inside the view (← / →)
        if (d.ended || (!d.playing && !A.awake)) snap();
      } else if (d.viewer === 'key') {
        frame.blur();                     // hand the keys back to the deck
        if (d.key === 'Escape') return;
        // a moment later, once focus is back in the deck
        setTimeout(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: d.key, shiftKey: d.shift, bubbles: true, cancelable: true })), 120);
      } else if (d.viewer === 'snapshot' && d.src && poster) {
        poster.src = d.src;               // the print still follows what was last shown
      } else if (d.viewer === 'error') {
        status.textContent = '3D view could not load: ' + d.message;
      }
    };
    let snapT = 0;
    function snap() { clearTimeout(snapT); snapT = setTimeout(() => send({ viewer: 'snapshot', id: slug }), 120); }

    /* first arrival plays the slide's step once (reduced motion: the viewer shows its end state instead) */
    function arrive() {
      send({ viewer: 'wake' });
      if (!A.visited) { A.visited = true; A.reveal = true; send({ viewer: 'step', n: A.n, play: autoplay && !RM.matches }); }
    }
    A.setAwake = (on) => {
      if (on === A.awake) return;
      A.awake = on;
      if (on) { load(true); if (A.ready) arrive(); }
      else {
        if (root.contains(document.activeElement)) document.activeElement.blur();
        stage.classList.remove('is-focus');
        if (A.ready) { snap(); setTimeout(() => send({ viewer: 'sleep' }), 160); }
      }
    };

    /* keys while focus is inside the assembly (the deck leaves ← / → to us, see data-own-keys) */
    root.tabIndex = -1;
    root.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); move(e.key === 'ArrowRight' ? 1 : -1); }
      else if (e.key === 'Escape') { e.preventDefault(); root.blur(); document.activeElement?.blur?.(); }
    });
    /* show the focus ring on the 3D view while it has the keys (focus inside an iframe is invisible otherwise) */
    addEventListener('blur', () => setTimeout(() => stage.classList.toggle('is-focus', document.activeElement === frame), 0));
    addEventListener('focus', () => stage.classList.remove('is-focus'));
    frame.addEventListener('focus', () => stage.classList.add('is-focus'));
    document.addEventListener('focusin', () => stage.classList.toggle('is-focus', document.activeElement === frame));

    render(A.n);
    all.push(A);
  }

  /* Framing. The viewer replays the video's camera, which frames the finished assembly for a 16:9 film with a wide
     margin round it; on a slide that leaves the model small in a dead field. In the opening states (the parts overview
     and the finished assembly) the deck zooms that camera in until the model fills the view (about 90 % of its width or
     86 % of its height, whichever comes first), and eases back to the film's framing for the guided steps. Once the
     audience takes the camera (drag, scroll) the zoom is left as it is. Uses the viewer's embedding hook,
     window.__viewer (same origin); without it (file://, another origin) the viewer keeps its own framing.
     The same hook gives the design light path a readable line: see lightPath below.
     window.ApertureViewerStage(V) applies both to a viewer opened on its own (the poster capture, README "Posters"),
     so a poster shows exactly the frame the slide opens on. */
  const OPEN_ELEV = 52 * Math.PI / 180;   // opening states look down on the bench at least this steeply (the film: ≈ 31°)
  const FILL_W = .84, FILL_H = .8;        // the model's share of the view's width and height, whichever binds first
  function frameOpening(A) {
    let V; try { V = A.frame.contentWindow.__viewer } catch (e) { return }
    stageViewer(V);
  }
  function stageViewer(V) {
    if (!V || !V.renderer || !V.camera || V.apertureFrame) return;
    V.apertureFrame = true;
    const { renderer, camera, scene, st, sections } = V, LASTN = sections[sections.length - 1].n;
    const syncBeam = lightPath(scene);
    const V3 = camera.position.constructor, Q = camera.quaternion.constructor, q = new V3();
    const draw = renderer.render.bind(renderer);
    let zoom = camera.zoom || 1, cx = 0, cy = 0, section = -1, box = null, mid = null, frames = 0, lift = 0;
    // the film's camera as the viewer last set it, and the camera as this hook last left it (to tell the two apart)
    const base = { p: camera.position.clone(), q: camera.quaternion.clone() }, mine = { p: new V3(NaN, 0, 0), q: new Q() };
    const fwd = new V3(), right = new V3(), piv = new V3(), off = new V3(), rot = new Q();
    const sectionAt = (f) => { let i = 0; for (let k = 0; k < sections.length; k++) if (f >= sections[k].f0) i = k; return i };
    function measure() {                                  // corners of every visible part (not the shadow floor), in the world
      scene.updateMatrixWorld();
      const pts = [];
      scene.traverseVisible((o) => {
        if (!o.isMesh || !o.geometry) return;
        const m = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!m || m.isShadowMaterial || o.userData.apertureGlow || (m.transparent && m.opacity < .05)) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const b = o.geometry.boundingBox;
        for (let k = 0; k < 8; k++) pts.push(new V3(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).applyMatrix4(o.matrixWorld));
      });
      return pts.length ? pts : null;
    }
    function fit() {
      const i = sectionAt(st.frame), n = sections[i].n, open = n === 0 || n === LASTN;
      if (!st.guided) { section = i; return }             // the audience has the camera
      // start from the film's camera: the viewer writes it only while the film moves, so a camera still where this
      // hook left it means "the same film camera as before"
      if (camera.position.equals(mine.p) && camera.quaternion.equals(mine.q)) { camera.position.copy(base.p); camera.quaternion.copy(base.q) }
      else { base.p.copy(camera.position); base.q.copy(camera.quaternion) }
      let want = 1, wx = 0, wy = 0, wantLift = 0;
      if (open) {
        if (i !== section || !box || frames % 30 === 0) { box = measure(); mid = box && centre(box) }
        if (mid) {
          fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
          wantLift = Math.max(0, OPEN_ELEV - Math.asin(Math.min(1, Math.max(-1, -fwd.dot(camera.up)))));
        }
      }
      const k = section < 0 ? 1 : .14;                    // the first frame snaps, later changes ease
      lift += (wantLift - lift) * k;
      if (lift > 1e-4 && mid) {
        // look down on the bench a little more steeply: the camera swings up round the point on its line of sight
        // nearest the model's middle, so the board reads as a plate and the model fills the height of the view
        fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
        piv.copy(camera.position).addScaledVector(fwd, off.copy(mid).sub(camera.position).dot(fwd));
        right.crossVectors(fwd, camera.up).normalize();
        rot.setFromAxisAngle(right, -lift);
        camera.position.sub(piv).applyQuaternion(rot).add(piv);
        camera.quaternion.premultiply(rot);
      }
      // the canvas's own aspect, every frame: setViewOffset() below overwrites camera.aspect with fullWidth / fullHeight,
      // so a square offset frame would squash the view to 1:1 and stretch the model across a wide stage
      const cw = renderer.domElement.clientWidth, ch = renderer.domElement.clientHeight;
      const asp = cw > 0 && ch > 0 ? cw / ch : camera.aspect;
      camera.aspect = asp;
      if (open && box) {
        camera.zoom = 1; camera.clearViewOffset(); camera.updateMatrixWorld();
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (const w of box) { q.copy(w).project(camera); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y) }
        if (x1 > x0 && y1 > y0) { want = Math.max(.5, Math.min(3, 2 * FILL_W / (x1 - x0), 2 * FILL_H / (y1 - y0))); wx = (x0 + x1) / 2; wy = (y0 + y1) / 2 }
      }
      zoom += (want - zoom) * k; cx += (wx - cx) * k; cy += (wy - cy) * k;
      section = i; frames++;
      camera.zoom = zoom;
      // a lens shift (the frustum slides, the camera stays) puts the model's middle in the middle of the view
      if (Math.abs(cx) + Math.abs(cy) > 1e-4) camera.setViewOffset(2000 * asp, 2000, zoom * cx * 1000 * asp, -zoom * cy * 1000, 2000 * asp, 2000); else camera.clearViewOffset();
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      mine.p.copy(camera.position); mine.q.copy(camera.quaternion);
    }
    function centre(pts) {
      const lo = pts[0].clone(), hi = pts[0].clone();
      for (const p of pts) { lo.min(p); hi.max(p) }
      return lo.add(hi).multiplyScalar(.5);
    }
    renderer.render = (sc, cam) => { if (cam === camera) { try { fit(); syncBeam() } catch (e) { /* keep the film's framing */ } } draw(sc, cam) };
  }

  /* The design light path. The viewer draws it as 0.6 mm teal rods, tone-mapped with the parts: on a slide that is a
     hairline you can barely see. Here the rod becomes a lit core (pale teal, 1.1 mm, outside the tone mapping) inside
     five open sleeves of the deck's teal, 1.8 to 7 mm, added on top of each other so the glow falls off softly from
     the core: light, not paint. The sleeves follow the rod's own fade (it appears in the last shot only, as in the
     video) and hide behind the parts like the rod does. */
  const GLOW = [[1.8, .24], [2.6, .17], [3.6, .12], [5, .08], [7, .05]];   // radius in mm, opacity
  function lightPath(scene) {
    const rods = [], glows = [];
    scene.traverse((o) => {
      const m = o.material;
      if (o.isMesh && o.geometry?.type === 'CylinderGeometry' && m?.isMeshBasicMaterial && m.transparent && !o.userData.apertureGlow) rods.push(o);
    });
    for (const rod of rods) {
      const m = rod.material, P = rod.geometry.parameters;
      m.color.setHex(0xa6f5e0); m.toneMapped = false; m.needsUpdate = true;
      rod.scale.set(1.1 / P.radiusTop, 1, 1.1 / P.radiusTop);
      const sleeve = new rod.geometry.constructor(1, 1, P.height, 32, 1, true);   // open ends: no flat caps on the glow
      for (const [r, a] of GLOW) {
        const g = rod.clone(), gm = m.clone();
        gm.color.setHex(0x46d6b0); gm.blending = 2; gm.depthWrite = false; gm.toneMapped = false; gm.opacity = 0; gm.needsUpdate = true;   // 2: THREE.AdditiveBlending
        g.geometry = sleeve; g.material = gm; g.scale.set(r, 1, r); g.userData.apertureGlow = true; g.renderOrder = 1;
        rod.parent.add(g); glows.push([gm, m, a]);
      }
    }
    return () => { for (const [gm, m, a] of glows) { gm.opacity = m.opacity * a; gm.visible = m.visible } };   // the viewer fades the rod's material
  }
  window.ApertureViewerStage = stageViewer;

  document.querySelectorAll('.assembly[data-assembly]').forEach(setup);
  if (!all.length) return;

  addEventListener('message', (e) => {
    const A = all.find((a) => a.frame && e.source === a.frame.contentWindow);
    if (A && e.data && typeof e.data.viewer === 'string') A.onMessage(e.data);
  });

  /* lazy: load when the slide comes within a screen; run only while it holds most of the view */
  const near = new IntersectionObserver((es) => es.forEach((en) => {
    if (en.isIntersecting) all.find((a) => a.root === en.target)?.load();
  }), { rootMargin: '100% 0px' });
  const seen = new IntersectionObserver((es) => es.forEach((en) => {
    // most of the slide, or most of the screen (tall phone slides), is in view
    const on = en.isIntersecting && (en.intersectionRatio >= 0.55 || en.intersectionRect.height >= innerHeight * 0.55);
    all.find((a) => a.root.closest('.slide') === en.target)?.setAwake(on);
  }), { threshold: [0, 0.2, 0.35, 0.5, 0.55, 0.65, 0.8, 1] });
  all.forEach((a) => { near.observe(a.root); seen.observe(a.root.closest('.slide') || a.root); });
  addEventListener('beforeprint', () => all.forEach((a) => a.setAwake(false)));
})();
