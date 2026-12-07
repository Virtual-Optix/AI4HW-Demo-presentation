/* Aperture decks: rendered clips. A <video> in a .clip figure plays (muted, looped) only while its slide is in view
   and starts from the top each time the slide comes back; with reduced motion it stays on its poster.
   Markup: <figure class="clip panel"><video src="media/….mp4" poster="media/….webp" muted loop playsinline preload="metadata"></video>…</figure>

   Captions (optional): give the video data-captions="<key>" and load a sidecar that sets window.ApertureClips[<key>]
   = { poster: s, captions: [[start, end, text], …], readout?: { from, to, keys: [[t, dz µm, tilt °, R m|null], …] } }
   (times in seconds) before this script; add clips.css and, under the video,
     <figcaption class="clip__text"><p class="clip__ro"><span data-ro="idle">…</span></p><p class="clip__cap"></p></figcaption>
   The current caption follows video.currentTime frame by frame. Every caption (and readout state) is laid out in the
   same grid cell and only the current one is visible, so the caption area is as tall as the longest caption and the
   layout never jumps. Until the clip first plays, with reduced motion and in print, the poster's caption shows. */
(() => {
  const RM = matchMedia('(prefers-reduced-motion: reduce)');
  const vids = [...document.querySelectorAll('.clip video')];
  if (!vids.length) return;

  const M = '\u2212', SP = '\u2007';                     // minus sign; figure space keeps the columns still
  const num = (x, d, w) => ((x < 0 ? M : '+') + Math.abs(x).toFixed(d)).padStart(w, SP);
  const roText = ([, dz, tilt, R]) => 'simulation readout \u00b7 \u0394z ' + num(dz, 1, 6) + ' \u00b5m \u00b7 tilt '
    + num(tilt, 1, 5) + '\u00b0 \u00b7 R ' + (R == null ? '\u221e' : num(R, 1, 1) + ' m');

  function captions(v) {
    const D = (window.ApertureClips || {})[v.dataset.captions];
    const fig = v.closest('.clip'), cap = fig && fig.querySelector('.clip__cap'), ro = fig && fig.querySelector('.clip__ro');
    if (!D || !cap) return null;
    const span = (t, cls) => { const s = document.createElement('span'); s.textContent = t; if (cls) s.className = cls; return s };
    const at = (t) => D.captions.findIndex(([a, b]) => t >= a && t < b);
    const key = (t) => {                                  // the readout keyframe in force at t, or null outside its span
      const R = D.readout; if (!R || t < R.from || t >= R.to) return null;
      let lo = 0, hi = R.keys.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (R.keys[m][0] <= t) lo = m; else hi = m - 1 }
      return R.keys[lo];
    };
    if (v.poster && !fig.querySelector('.clip__poster')) {   // print shows the poster, never a half-played frame
      const im = new Image(); im.className = 'clip__poster'; im.alt = ''; im.decoding = 'async'; im.src = v.poster; v.after(im);
    }
    const p = at(D.poster);
    cap.replaceChildren(...D.captions.map(([, , text], i) => span(text, i === p ? 'is-poster' : '')));
    const caps = [...cap.children];
    let idle = null, live = null;
    if (ro) {
      idle = ro.querySelector('[data-ro="idle"]') || ro.appendChild(span(''));
      ro.querySelectorAll('span:not([data-ro="idle"])').forEach((s) => s.remove());
      const pk = key(D.poster);
      if (pk) { ro.append(span(roText(pk), 'is-poster')); live = ro.appendChild(span(roText(pk))) }
      else idle.classList.add('is-poster');
      ro.setAttribute('aria-hidden', 'true');           // instrument values: decoration for sighted viewers only
    }
    let ci = -2, rk;
    let poster = true;                                    // the poster shows until the clip first plays
    const show = (t) => {
      const i = at(t);
      if (i !== ci) { caps.forEach((s, k) => s.classList.toggle('is-on', k === i)); ci = i }
      if (ro) {
        const k = key(t);
        if (k !== rk) {
          rk = k; if (k && live) live.textContent = roText(k);
          idle.classList.toggle('is-on', !k); if (live) live.classList.toggle('is-on', !!k);
        }
      }
    };
    const sync = () => show(poster || RM.matches ? D.poster : v.currentTime);
    // follow the frames while playing: requestVideoFrameCallback gives the presented frame's media time
    const rvfc = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
    let raf = 0;
    const tick = (now, meta) => {
      if (v.paused) { raf = 0; return }
      show(poster ? D.poster : meta && meta.mediaTime != null ? meta.mediaTime : v.currentTime);
      raf = rvfc ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
    };
    v.addEventListener('playing', () => { poster = false; if (!raf) raf = rvfc ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick); sync() });
    ['seeked', 'timeupdate', 'pause'].forEach((e) => v.addEventListener(e, () => { if (!raf || v.paused) sync() }));
    RM.addEventListener('change', sync);
    sync();
    return { show, D };
  }

  const io = new IntersectionObserver((es) => es.forEach((en) => {
    const v = en.target.__clip; if (!v) return;
    if (en.isIntersecting && !RM.matches) { v.currentTime = 0; v.play().catch(() => {}) }
    else if (!en.isIntersecting) v.pause();
  }), { threshold: .5 });
  vids.forEach((v) => {
    v.removeAttribute('autoplay'); v.muted = true;
    if (v.dataset.captions) captions(v);
    const s = v.closest('.slide') || v; s.__clip = v; io.observe(s);
  });
})();
