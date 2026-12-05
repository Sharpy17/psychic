// Ink: the flat, hand-drawn look and the old cartoon film over it.
// Loaded in <head>; it adds its layers once the body exists.
// It adds:
//   - SVG filters that make ink lines wobble like they were drawn by hand (#ink-rough, #ink-rough-big),
//     reseeded eight times a second so the lines "boil" like redrawn animation frames;
//   - the film: grain, dust, hairs and scratches at 12 frames a second, a vignette and a flicker.
(() => {
  const root = document.documentElement;
  root.classList.add('ink');


  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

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
    film.innerHTML = '<div class="ink-tone"></div><div class="ink-grain"></div><canvas class="ink-dirt"></canvas><div class="ink-vignette"></div><div class="ink-flicker"></div>';
    document.body.append(film);
    if (!still) dirt(film.querySelector('.ink-dirt'));
  }

  // Dust, hairs and scratches, redrawn 12 times a second like a worn print going through a projector.
  function dirt(canvas) {
    const g = canvas.getContext('2d');
    let w = 0, h = 0, scratches = [];
    const size = () => {
      const s = Math.min(1, 900 / Math.max(innerWidth, 1)); // a small canvas, stretched: dirt is soft anyway
      w = canvas.width = Math.round(innerWidth * s);
      h = canvas.height = Math.round(innerHeight * s);
    };
    size();
    addEventListener('resize', size);
    let last = 0;
    const frame = (t) => {
      requestAnimationFrame(frame);
      if (t - last < 83 || document.hidden || root.classList.contains('lite')) return;
      last = t;
      g.clearRect(0, 0, w, h);
      // specks of dust, mostly dark, a few light (a scratch in the emulsion)
      const n = 1 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) {
        const light = Math.random() < 0.25;
        g.fillStyle = light ? 'rgba(255,246,220,.55)' : 'rgba(30,18,10,.55)';
        g.beginPath();
        const r = 0.5 + Math.random() * 1.8;
        g.ellipse(Math.random() * w, Math.random() * h, r, r * (0.5 + Math.random()), Math.random() * 3, 0, Math.PI * 2);
        g.fill();
      }
      // now and then a hair
      if (Math.random() < 0.05) {
        g.strokeStyle = 'rgba(30,18,10,.45)';
        g.lineWidth = 0.8;
        g.beginPath();
        let x = Math.random() * w, y = Math.random() * h;
        g.moveTo(x, y);
        for (let k = 0; k < 4; k++) { x += (Math.random() - 0.5) * 40; y += (Math.random() - 0.5) * 40; g.quadraticCurveTo(x + 10, y - 10, x, y); }
        g.stroke();
      }
      // vertical scratches that hang around for a few frames and drift
      if (Math.random() < 0.04) scratches.push({ x: Math.random() * w, life: 3 + Math.floor(Math.random() * 10), a: 0.12 + Math.random() * 0.2 });
      scratches = scratches.filter((s) => s.life-- > 0);
      for (const s of scratches) {
        s.x += (Math.random() - 0.5) * 2;
        g.fillStyle = `rgba(255,246,220,${s.a})`;
        g.fillRect(s.x, 0, 0.8, h);
      }
    };
    requestAnimationFrame(frame);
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
  // shimmers. Eight times a second: the shared wobble filter gets a new seed (every outline
  // redraws), each painted letter twitches a little, and the painting behind drifts a pixel now and then (gate weave of an old projector).
  const SEEDS = [2, 11, 23];
  function boil() {
    const turb = [...document.querySelectorAll('#ink-rough feTurbulence, #ink-rough-big feTurbulence')];
    const bg = document.querySelector('.ink-bg');
    let f = 0, last = 0;
    const tick = (t) => {
      requestAnimationFrame(tick);
      if (t - last < 125) return;
      last = t;
      if (document.hidden || root.classList.contains('lite') || root.classList.contains('intro-on')) return;
      f = (f + 1) % 3;
      for (const el of turb) el.setAttribute('seed', SEEDS[f] + (el.closest('#ink-rough-big') ? 3 : 0));
      root.dataset.boil = f;
      for (const l of document.querySelectorAll('.ink-ltr')) {
        l.style.setProperty('--jx', `${((Math.random() - 0.5) * 0.012).toFixed(3)}em`);
        l.style.setProperty('--jy', `${((Math.random() - 0.5) * 0.012).toFixed(3)}em`);
        l.style.setProperty('--jr', `${((Math.random() - 0.5) * 0.7).toFixed(2)}deg`);
      }
      if (bg && Math.random() < 0.2) bg.style.transform = `translate(${(Math.random() - 0.5) * 1.2}px, ${(Math.random() - 0.5) * 1.2}px)`;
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
    if (!still) boil();
    // Rooms draw their lobby later; letter any new titles as they appear.
    new MutationObserver(letters).observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
