// Ink: the flat, hand-drawn look and the old cartoon film over it.
// Loaded in <head>; it adds its layers once the body exists.
// It adds:
//   - SVG filters that make ink lines wobble like they were drawn by hand (#ink-rough, #ink-rough-big),
//     reseeded eight times a second so the lines "boil" like redrawn animation frames;
//   - the film: a still grain, a vignette and a faint flicker.
//   - a stronger, old-cartoon film (?film=strong, remembered; ?film=soft goes back): moving grain,
//     scanned dust, hairs and scratches, a darker gate and a gentle lamp flicker.
(() => {
  const root = document.documentElement;
  root.classList.add('ink');

  // Film strength switch: strong by default; ?film=soft (or ?film=strong) switches it, and the
  // choice is remembered on this device.
  const FILM_KEY = 'ink-film';
  try {
    const asked = new URLSearchParams(location.search).get('film');
    if (asked === 'strong' || asked === 'soft') localStorage.setItem(FILM_KEY, asked);
  } catch {}
  let strongFilm = true;
  try { strongFilm = localStorage.getItem(FILM_KEY) !== 'soft'; } catch {}
  if (strongFilm) root.classList.add('film-strong');



  const still = false; // motion is never reduced: the animation is the show

  const FILTERS = `
<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
  <defs>
    <filter id="ink-rough" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="2" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="2.2" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="ink-rough-big" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.02" numOctaves="2" seed="5" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="5" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
  </defs>
</svg>`;

  function addFilm() {
    document.body.insertAdjacentHTML('afterbegin', FILTERS);
    const film = document.createElement('div');
    film.className = 'ink-film';
    film.setAttribute('aria-hidden', 'true');
    // No dust or scratches: specks popping in and out read as pixels jumping.
    film.innerHTML = '<div class="ink-tone"></div><div class="ink-grain"></div><div class="ink-vignette"></div><div class="ink-flicker"></div>';
    document.body.append(film);
    if (strongFilm) strongFilmLayer(film);
  }

  // The strong film: everything steps together at 12 fps, like a projector, never every frame.
  // Dust, hairs and scratches are real film scans (two short loops, public/video/film-*.webm):
  // dark dirt is multiplied in, light specks and scratches are screened in, so only the specks
  // change the picture and the colours stay as they are.
  function strongFilmLayer(film) {
    const before = film.querySelector('.ink-vignette');
    // The clips play hidden; each tick their current frame is painted into a small canvas. A canvas
    // that changes 12 times a second is cheap to blend over the page; a full-screen <video> with a
    // blend mode is blended again on every display frame and halved the frame rate.
    const clip = src => {
      const v = document.createElement('video');
      v.src = src;
      Object.assign(v, { muted: true, loop: true, playsInline: true, autoplay: !still, preload: 'auto' });
      v.setAttribute('aria-hidden', 'true');
      v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
      document.body.append(v);
      return v;
    };
    const clips = [clip('/video/film-dark.webm'), clip('/video/film-light.webm')];
    // The two loops start at different points so their cycles never line up.
    clips[1].addEventListener('loadedmetadata', () => { clips[1].currentTime = 3.1; }, { once: true });
    const scans = ['ink-scan ink-scan-dark', 'ink-scan ink-scan-light'].map(cls => {
      const cv = document.createElement('canvas');
      cv.className = cls;
      film.insertBefore(cv, before);
      return cv;
    });
    const sizeScans = () => {
      for (const cv of scans) { cv.width = Math.ceil(innerWidth / 2); cv.height = Math.ceil(innerHeight / 2); }
    };
    sizeScans();
    addEventListener('resize', sizeScans);
    function paintScans() {
      clips.forEach((v, i) => {
        if (v.readyState < 2) return;
        const cv = scans[i], g = cv.getContext('2d');
        // cover: fill the canvas, cropping the clip's overflow
        const k = Math.max(cv.width / v.videoWidth, cv.height / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
        g.drawImage(v, (cv.width - w) / 2, (cv.height - h) / 2, w, h);
      });
    }
    const flicker = film.querySelector('.ink-flicker');
    // Grain: fresh random noise for every frame (no tile, so no pattern), drawn at half size and
    // scaled up so each grain is a soft dot of two or three pixels, like film rather than pixels.
    const grainCv = document.createElement('canvas');
    grainCv.className = 'ink-fgrain';
    film.insertBefore(grainCv, before);
    const gg = grainCv.getContext('2d');
    let grains = [];
    const makeGrain = () => {
      const gw = Math.ceil(innerWidth / 2), gh = Math.ceil(innerHeight / 2);
      grainCv.width = gw; grainCv.height = gh;
      grains = [];
      for (let f = 0; f < (still ? 1 : 6); f++) {
        const im = gg.createImageData(gw, gh), d = im.data;
        for (let i = 0; i < d.length; i += 4) {
          const v = 128 + (Math.random() + Math.random() + Math.random() - 1.5) * 120; // near-gaussian
          d[i] = d[i + 1] = d[i + 2] = v;
          d[i + 3] = 255;
        }
        grains.push(im);
      }
      gg.putImageData(grains[0], 0, 0);
    };
    makeGrain();
    let grainTimer;
    addEventListener('resize', () => { clearTimeout(grainTimer); grainTimer = setTimeout(makeGrain, 300); });
    if (still) return;
    // The clips rest while the tab is hidden or the page runs lite.
    const syncClips = () => {
      const run = !document.hidden && !root.classList.contains('lite');
      for (const v of clips) run ? v.play().catch(() => {}) : v.pause();
    };
    document.addEventListener('visibilitychange', syncClips);
    new MutationObserver(syncClips).observe(root, { attributes: true, attributeFilter: ['class'] });
    const rnd = (a, b) => a + Math.random() * (b - a);
    let flick = 0, flickTo = 0, grainAt = 0, last = 0;
    function frame() {
      paintScans();
      // A different grain frame each time (never the same one twice in a row).
      grainAt = (grainAt + 1 + ((Math.random() * (grains.length - 1)) | 0)) % grains.length;
      if (grains[grainAt]) gg.putImageData(grains[grainAt], 0, 0);
      // The flicker eases toward a new, small level every few frames instead of jumping.
      if (Math.random() < 0.3) flickTo = rnd(0, 0.025);
      flick += (flickTo - flick) * 0.5;
      flicker.style.opacity = flick.toFixed(3);
    }
    function tick(now) {
      requestAnimationFrame(tick);
      if (now - last < 1000 / 12 || document.hidden || root.classList.contains('lite')) return;
      last = now;
      frame();
    }
    requestAnimationFrame(tick);
  }

  // Hand-painted lettering: each letter of the big titles sits a little off the line, at its own
  // tilt. The words stay readable to screen readers (one hidden copy), the letters are decoration.
  const BOUNCE = '.bill-huge, .sec-title, .daily-ad .ad-big, .ticket b, .lobby h2, .bill-small';
  function bounce(el, seed) {
    if (el.dataset.inkBounced) return;
    el.dataset.inkBounced = '1';
    let k = seed;
    const rnd = () => { k = (k * 9301 + 49297) % 233280; return k / 233280; };
    for (const node of [...el.childNodes]) {
      if (node.nodeType !== 3 || !node.textContent.trim()) continue;
      const text = node.textContent;
      const frag = document.createDocumentFragment();
      const said = document.createElement('span');
      said.className = 'visually-hidden';
      said.textContent = text;
      frag.append(said);
      const shown = document.createElement('span');
      shown.setAttribute('aria-hidden', 'true');
      // Words stay whole (so a line never breaks inside one); letters bounce within them.
      for (const part of text.split(/(\s+)/)) {
        if (!part) continue;
        if (!part.trim()) { shown.append(part); continue; }
        const word = document.createElement('span');
        word.className = 'ink-word';
        for (const ch of part) {
          const s = document.createElement('span');
          s.className = 'ink-ltr';
          s.textContent = ch;
          s.style.setProperty('--r', `${((rnd() - 0.5) * 9).toFixed(1)}deg`);
          s.style.setProperty('--y', `${((rnd() - 0.5) * 0.09).toFixed(3)}em`);
          word.append(s);
        }
        shown.append(word);
      }
      frag.append(shown);
      node.replaceWith(frag);
    }
  }
  function letters() {
    document.querySelectorAll(BOUNCE).forEach((el, i) => bounce(el, 17 + i * 31));
  }

  // Line boil: in hand-drawn animation every frame is traced again, so even a still drawing
  // shimmers. Eight times a second the shared wobble filter gets a new seed (every outline
  // redraws) and each painted letter twitches a little.
  const SEEDS = [2, 11, 23];
  function boil() {
    const turb = [...document.querySelectorAll('#ink-rough feTurbulence, #ink-rough-big feTurbulence')];
    let f = 0, last = 0;
    const tick = (t) => {
      requestAnimationFrame(tick);
      if (t - last < 125) return;
      last = t;
      if (document.hidden || root.classList.contains('lite') || root.classList.contains('intro-on')) return;
      f = (f + 1) % 3;
      for (const el of turb) el.setAttribute('seed', SEEDS[f] + (el.closest('#ink-rough-big') ? 3 : 0));
      for (const l of document.querySelectorAll('.ink-ltr')) {
        l.style.setProperty('--jx', `${((Math.random() - 0.5) * 0.012).toFixed(3)}em`);
        l.style.setProperty('--jy', `${((Math.random() - 0.5) * 0.012).toFixed(3)}em`);
        l.style.setProperty('--jr', `${((Math.random() - 0.5) * 0.7).toFixed(2)}deg`);
      }
    };
    requestAnimationFrame(tick);
  }

  function start() {
    const bg = document.createElement('div');
    bg.className = 'ink-bg';
    bg.setAttribute('aria-hidden', 'true');
    document.body.prepend(bg);
    addFilm();
    letters();
    // The line boil belongs to the strong film; the soft version holds every line still.
    if (!still && strongFilm) boil();
    // The "Try demo" banner unrolls once the intro is over and it is on screen (see .rolled).
    const flag = document.querySelector('.demo-flag-wrap');
    if (flag) {
      let seen = false;
      const roll = () => { if (seen && !root.classList.contains('intro-on')) { flag.classList.add('rolled'); io.disconnect(); } };
      const io = new IntersectionObserver(es => { seen = es.some(e => e.isIntersecting); roll(); }, { threshold: 0.6 });
      io.observe(flag);
      document.addEventListener('intro:done', () => setTimeout(roll, 350));
    }
    // A ticket's entrance plays once (see .tk-done in ink.css).
    document.addEventListener('animationend', e => {
      if (e.animationName === 'tk-in') e.target.classList.add('tk-done');
    });
    // Rooms draw their lobby later; letter any new titles as they appear.
    new MutationObserver(letters).observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
