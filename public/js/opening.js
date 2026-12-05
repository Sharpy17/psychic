// The opening picture. The painted city at dusk, the circus the only colour in it. The big top's
// door glows, the front page bursts out of it, tumbles up toward the window, comes at the camera
// and lands exactly where the live page sits. Meanwhile the city settles into the page's own
// background painting, so when the picture dissolves the live site is already there underneath.
// Everything is a function of the clock t, so any moment can be drawn on its own (?t=3.2).
// The paper's flapping changes on twos (12 drawings a second); the camera moves smoothly.
// Plays when html[data-intro="full"] (decided in the page's <head>); fires "intro:done" at the end.
(() => {
  const root = document.documentElement;
  const stage = document.getElementById('opening');
  if (!stage) return;
  if (root.dataset.intro !== 'full') { stage.remove(); return; }

  const canvas = stage.querySelector('.opening-canvas');
  const ctx = canvas.getContext('2d');
  const sheet = document.querySelector('.sheet');
  const q = new URLSearchParams(location.search);

  const T = {
    fadeIn: [0, 0.7],
    push: [0, 3.4],      // a slow push toward the circus
    glow: [0.7, 1.25],   // the door brightens: something is coming
    fly: [1.0, 3.2],     // out of the door, tumbling up toward the window
    come: [3.2, 4.1],    // on at the camera, while the city settles into the page's painting
    slap: 4.1,           // lands where the page sits
    fade: [4.45, 5.0],   // and the picture dissolves into the live page
  };
  // Where things are in the painting (keyframe K1, 1672 x 941; scaled to the image's real size).
  const K = { w: 1672, h: 941 };
  const DOOR = { x: 1100, y: 585 }, FOCUS = { x: 1060, y: 520 }, WINDOW = { x: 560, y: 370 };
  const PAPER_DPR = 2; // the paper images are photographed at 2x

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, u) => a + (b - a) * u;
  const span = (t, [a, b]) => clamp((t - a) / (b - a));
  const easeIO = (u) => u * u * (3 - 2 * u);
  const easeOut = (u) => 1 - (1 - u) ** 3;
  const twos = (t) => Math.floor(t * 12) / 12;
  const hash = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
  const bezier = (p0, p1, p2, p3, u) => {
    const v = 1 - u;
    return {
      x: v * v * v * p0.x + 3 * v * v * u * p1.x + 3 * v * u * u * p2.x + u * u * u * p3.x,
      y: v * v * v * p0.y + 3 * v * v * u * p1.y + 3 * v * u * u * p2.y + u * u * u * p3.y,
    };
  };
  const D2R = Math.PI / 180;
  const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

  let city, scene, paper, paperDark, vw = 0, vh = 0, dpr = 1;
  let start = null, done = false;

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1);
    vw = innerWidth; vh = innerHeight;
    canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
  }

  // A flat dark copy of the paper, for the strips turned away as it flaps (flat bands, no gradient).
  function darkOf(img) {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = '#3b2b22'; g.fillRect(0, 0, c.width, c.height);
    return c;
  }

  // ---------- the camera on the city ----------
  function camera(t) {
    const sx = city.width / K.w;
    const portrait = vw / vh < 1.2;
    const base = Math.max(vw / city.width, vh / city.height); // cover
    const u = easeIO(span(t, T.push));
    const S = base * (1 + 0.07 * u);
    const bias = portrait ? 1 : 0.25 * u; // portrait screens frame the circus from the start
    const halfW = vw / (2 * S), halfH = vh / (2 * S);
    const cx = clamp(lerp(city.width / 2, FOCUS.x * sx, bias), halfW, city.width - halfW);
    const cy = clamp(lerp(city.height / 2, FOCUS.y * sx, bias * 0.6), halfH, city.height - halfH);
    return { S, sx, toScreen: (p) => ({ x: (p.x * sx - cx) * S + vw / 2, y: (p.y * sx - cy) * S + vh / 2 }), tl: { x: -cx * S + vw / 2, y: -cy * S + vh / 2 } };
  }

  // The page's background exactly as css/ink.css lays it (.ink-bg: 6px past each edge, the
  // painting cover-fitted at centre 30%, under a light dusk wash), so the hand-off has no seam.
  function drawScene(alpha) {
    if (alpha <= 0) return;
    const w = vw + 12, h = vh + 12;
    const s = Math.max(w / scene.width, h / scene.height);
    const iw = scene.width * s, ih = scene.height * s;
    ctx.globalAlpha = alpha;
    ctx.drawImage(scene, -6 + (w - iw) * 0.5, -6 + (h - ih) * 0.3, iw, ih);
    const wash = ctx.createLinearGradient(0, -6, 0, vh + 6);
    wash.addColorStop(0, 'rgba(27,18,14,.08)'); wash.addColorStop(1, 'rgba(27,18,14,.4)');
    ctx.fillStyle = wash; ctx.fillRect(0, 0, vw, vh);
    ctx.globalAlpha = 1;
  }

  // Where the paper ends up: on the live sheet, at the same size.
  function landing() {
    const r = sheet.getBoundingClientRect();
    const s = r.width / (paper.width / PAPER_DPR) / PAPER_DPR; // image px -> screen px
    return { x: r.left + r.width / 2, y: r.top + (paper.height * s) / 2, s, rot: 0, flip: 1, amp: 0, phase: 0 };
  }

  // ---------- the paper's pose at time t, in screen pixels ----------
  function paperPose(t, cam) {
    if (t < T.fly[0]) return null;
    const final = landing();
    const startS = (0.03 * city.width) / paper.width * cam.S;
    const winS = (0.5 * city.width) / paper.width * cam.S;
    const flyAt = (u) => {
      const pu = 1 - (1 - u) ** 1.5;
      const p = bezier(DOOR, { x: 1180, y: 260 }, { x: 760, y: 90 }, WINDOW, pu);
      return {
        ...cam.toScreen(p),
        s: lerp(startS, winS, u ** 1.7),
        rot: lerp(35, 4, easeOut(u)) + 30 * Math.sin(u * Math.PI * 3) * (1 - u),
        flip: 1 - 0.8 * Math.abs(Math.sin(u * Math.PI * 3)) * (1 - u),
        amp: 0.05 + 0.04 * (1 - u),
        phase: twos(t) * 9,
      };
    };
    if (t < T.come[0]) return flyAt(span(t, T.fly));
    // on at the camera: grows faster and faster, flattens, straightens
    const a = flyAt(1), v = span(t, T.come), e = easeIO(v), g = v ** 1.8;
    const pose = {
      x: lerp(a.x, final.x, e), y: lerp(a.y, final.y, e),
      s: a.s * (final.s / a.s) ** g,
      rot: lerp(a.rot, 0, e), flip: 1,
      amp: a.amp * (1 - v) ** 1.5, phase: twos(t) * 9,
    };
    if (t < T.slap) return pose;
    // landed: a squash that settles (cartoon timing: on twos), and a little shake
    const dt = t - T.slap;
    const sq = Math.exp(-dt * 10) * Math.cos(dt * 28) * 0.03;
    const sh = 5 * Math.exp(-dt * 10);
    const n = Math.floor(dt * 12);
    return { ...final, x: final.x + (hash(n) - 0.5) * sh, y: final.y + (hash(n + 50) - 0.5) * sh, sx: 1 + sq, sy: 1 - sq };
  }

  // The paper as vertical strips riding a wave, so it flaps.
  function drawPaper(p) {
    const iw = paper.width, ih = paper.height;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * D2R);
    ctx.scale(p.s * p.flip * (p.sx || 1), p.s * (p.sy || 1));
    if (p.amp < 0.002) {
      ctx.drawImage(paper, -iw / 2, -ih / 2);
    } else {
      const N = 32, sw = iw / N;
      for (let i = 0; i < N; i++) {
        const u = (i + 0.5) / N;
        const w = p.phase + u * Math.PI * 1.6;
        const lift = 0.35 + 0.65 * u; // the trailing edge flaps most
        const yo = p.amp * ih * Math.sin(w) * lift;
        const hs = 1 - p.amp * 0.5 * Math.abs(Math.cos(w)) * lift;
        const dx = -iw / 2 + i * sw, dy = (-ih / 2) * hs + yo;
        ctx.drawImage(paper, i * sw, 0, sw + 1, ih, dx, dy, sw + 1.5, ih * hs);
        const shade = Math.max(0, -Math.cos(w)) * p.amp * 2.4 * lift;
        if (shade > 0.01) {
          ctx.globalAlpha = Math.min(0.28, shade);
          ctx.drawImage(paperDark, i * sw, 0, sw + 1, ih, dx, dy, sw + 1.5, ih * hs);
          ctx.globalAlpha = 1;
        }
      }
    }
    ctx.restore();
  }

  // ---------- one moment ----------
  function draw(t) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#141312';
    ctx.fillRect(0, 0, vw, vh);
    const cam = camera(t);
    ctx.drawImage(city, cam.tl.x, cam.tl.y, city.width * cam.S, city.height * cam.S);

    // the doorway's light: a slow flicker on twos, and a swell just before the paper comes out
    const door = cam.toScreen(DOOR);
    const swell = Math.sin(Math.PI * span(t, T.glow));
    const flick = 0.1 + 0.05 * hash(Math.floor(t * 12));
    const r = 140 * cam.sx * cam.S * (1 + 0.6 * swell);
    const g = ctx.createRadialGradient(door.x, door.y, 0, door.x, door.y, r);
    g.addColorStop(0, `rgba(255,200,110,${flick + 0.45 * swell})`);
    g.addColorStop(1, 'rgba(255,200,110,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = g; ctx.fillRect(door.x - r, door.y - r, r * 2, r * 2);
    ctx.globalCompositeOperation = 'source-over';

    // as the paper comes on, the city gives way to the page's own background painting
    drawScene(easeIO(span(t, [T.come[0] + 0.1, T.slap])));

    const p = paperPose(t, cam);
    if (p) drawPaper(p);

    const fade = 1 - easeIO(span(t, T.fadeIn));
    if (fade > 0) { ctx.fillStyle = `rgba(0,0,0,${fade})`; ctx.fillRect(0, 0, vw, vh); }
  }

  // ---------- run ----------
  function finish() {
    if (done) return;
    done = true;
    root.classList.remove('intro-on');
    if ('scrollRestoration' in history) history.scrollRestoration = 'auto';
    stage.classList.add('is-done');
    setTimeout(() => stage.remove(), 700);
    document.dispatchEvent(new Event('intro:done'));
  }

  function tick(now) {
    if (done) return;
    if (start === null) start = now;
    const t = q.has('t') ? Number(q.get('t')) : (now - start) / 1000;
    draw(t);
    if (!q.has('t') && t >= T.fade[0]) {
      // the live page is underneath, in the same place: dissolve into it
      stage.style.transition = `opacity ${(T.fade[1] - T.fade[0]).toFixed(2)}s ease-out`;
      stage.style.opacity = '0';
      if (t >= T.fade[1]) return finish();
    }
    requestAnimationFrame(tick);
  }

  stage.querySelector('.opening-skip').addEventListener('click', () => {
    stage.style.transition = 'opacity .35s ease-out';
    stage.style.opacity = '0';
    finish();
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !done) stage.querySelector('.opening-skip').click(); });

  scrollTo(0, 0);
  resize();
  addEventListener('resize', resize);
  const narrow = innerWidth < 700;
  Promise.all([
    load('img/ink/city.webp'),
    load('img/ink/scene.jpg'),
    load(narrow ? 'img/ink/paper-narrow.webp' : 'img/ink/paper-wide.webp'),
    document.fonts?.ready,
  ]).then(([c, s, p]) => {
    city = c; scene = s; paper = p; paperDark = darkOf(p);
    stage.classList.add('is-playing');
    requestAnimationFrame(tick);
  }, finish); // if the pictures can't load, just show the page
})();
