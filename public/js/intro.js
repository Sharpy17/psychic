// Opening sequence: a crumpled front page is tossed onto a desk, then unfolds into the live page.
//
// The paper is a triangle mesh. Its front is a snapshot of the real page (so the hand-off at the
// end is seamless) and its back is a painted "page 2". Every vertex knows where it sits on the flat
// sheet; unfolding bends the sheet around a sphere whose radius grows from ball size to infinity
// (arc length is kept, so it opens like real paper). The sheet curls toward the camera, so the
// print is on the inside of the ball and the outer layers peel open first. Crumple noise fades as
// it opens, and each facet is shaded from its normal so creases catch the lamp.
// Time is held "on twos" (12 fps) with per-frame jitter and film dirt, like stop-motion.
// A page can opt out with html[data-motion="smooth"]: then every display frame is drawn, the
// hand-held jitter and lamp flicker are dropped, and the stamp's impact is a damped sine shake.
//
// html[data-intro] is set in : "full" (first visit this session) or "none".
(() => {
  const root = document.documentElement;
  const MODE = root.dataset.intro;
  const SMOOTH = root.dataset.motion === 'smooth';
  const { rng } = window.PP;

  const W = 600, H = 800;       // sheet size in world units
  const R0 = 84;                // ball radius
  const TEX = 2;                // pixels per world unit for the painted textures
  const RESIDUE = 1.7;          // creases left once flat
  const STAMP = { x: 492, y: 64, s: 1 }; // where the Daily Poll seal lands, in sheet units (set from the page)
  const LIGHT = norm([-0.38, -0.55, 0.74]);

  function norm(v) {
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  }
  const clamp01 = v => Math.max(0, Math.min(1, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  // ---------- Mesh ----------
  function buildMesh(cols, rows) {
    const R = rng(1984);
    const n = (cols + 1) * (rows + 1);
    const m = {
      cols, rows, n,
      lx: new Float32Array(n), ly: new Float32Array(n), d: new Float32Array(n), a: new Float32Array(n),
      delay: new Float32Array(n), nx: new Float32Array(n), ny: new Float32Array(n), nz: new Float32Array(n),
      u: new Float32Array(n), v: new Float32Array(n),
      x: new Float32Array(n), y: new Float32Array(n), z: new Float32Array(n),
      sx: new Float32Array(n), sy: new Float32Array(n),
      tris: [],
    };
    const dMax = Math.hypot(W, H) / 2;
    for (let j = 0, k = 0; j <= rows; j++) {
      for (let i = 0; i <= cols; i++, k++) {
        const u = i / cols, v = j / rows;
        const lx = (u - 0.5) * W, ly = (v - 0.5) * H;
        m.u[k] = u;
        m.v[k] = v;
        m.lx[k] = lx;
        m.ly[k] = ly;
        m.d[k] = Math.hypot(lx, ly);
        m.a[k] = Math.atan2(ly, lx);
        // The outer layers (the sheet's edges) peel open first, the middle last.
        m.delay[k] = 0.24 * (1 - m.d[k] / dMax) + 0.07 * R();
        const edge = i === 0 || j === 0 || i === cols || j === rows ? 0.5 : 1;
        m.nx[k] = (R() * 2 - 1) * edge;
        m.ny[k] = (R() * 2 - 1) * edge;
        m.nz[k] = R() * 2 - 1;
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const k = j * (cols + 1) + i;
        m.tris.push([k, k + 1, k + cols + 2], [k, k + cols + 2, k + cols + 1]);
      }
    }
    m.order = m.tris.map((_, i) => i);
    m.depth = new Float32Array(m.tris.length);
    // For the cartoon ink: each triangle's neighbour across each edge (-1 on the sheet's border),
    // and a per-frame tone band and facing.
    const T = m.tris.length, seen = new Map();
    m.nbr = new Int32Array(T * 3).fill(-1);
    m.band = new Int8Array(T);
    m.front = new Uint8Array(T);
    m.tris.forEach((t, i) => {
      for (let e = 0; e < 3; e++) {
        const a = t[e], b = t[(e + 1) % 3], key = Math.min(a, b) * n + Math.max(a, b);
        const other = seen.get(key);
        if (other === undefined) seen.set(key, i * 3 + e);
        else { m.nbr[i * 3 + e] = (other / 3) | 0; m.nbr[other] = i; }
      }
    });
    return m;
  }

  // Positions every vertex for an unfold amount P (0 = ball, 1 = flat), centred on the origin.
  // `settle` (0-1) irons out the leftover creases at the very end.
  function deform(m, P, settle = 0) {
    const residue = RESIDUE * (1 - settle);
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < m.n; k++) {
      const p = clamp01((P - m.delay[k]) / 0.69);
      const curve = Math.pow(1 - p, 2.2) / R0;
      let x, y, z;
      if (curve < 1e-6) {
        x = m.lx[k]; y = m.ly[k]; z = 0;
      } else {
        // Stop just short of wrapping round the back: wrapped facets stretch into shards.
        const phi = Math.min(m.d[k] * curve, Math.PI * 0.94);
        const r = (1 / curve) * (1 + 0.06 * phi);
        const rho = r * Math.sin(phi);
        x = rho * Math.cos(m.a[k]);
        y = rho * Math.sin(m.a[k]);
        z = r * (1 - Math.cos(phi)); // curls toward the camera: print inside
      }
      const amp = R0 * 0.26 * Math.pow(1 - p, 1.2); // a rounder, cartoon ball: fewer sharp shards
      x += m.nx[k] * (amp + residue * 0.15);
      y += m.ny[k] * (amp + residue * 0.15);
      z += m.nz[k] * (amp + residue);
      m.x[k] = x; m.y[k] = y; m.z[k] = z;
      cx += x; cy += y; cz += z;
    }
    cx /= m.n; cy /= m.n; cz /= m.n;
    if (settle >= 1) cx = cy = cz = 0; // flat: keep the sheet exactly where the page is
    for (let k = 0; k < m.n; k++) { m.x[k] -= cx; m.y[k] -= cy; m.z[k] -= cz; }
  }

  function rotate(m, rx, ry, rz) {
    const [sx, cx, sy, cy, sz, cz] = [Math.sin(rx), Math.cos(rx), Math.sin(ry), Math.cos(ry), Math.sin(rz), Math.cos(rz)];
    for (let k = 0; k < m.n; k++) {
      let x = m.x[k], y = m.y[k], z = m.z[k];
      let t = y * cx - z * sx; z = y * sx + z * cx; y = t;
      t = x * cy + z * sy; z = -x * sy + z * cy; x = t;
      t = x * cz - y * sz; y = x * sz + y * cz; x = t;
      m.x[k] = x; m.y[k] = y; m.z[k] = z;
    }
  }

  // Light minus "flat" light: positive faces the lamp more than a flat sheet does.
  function shadeOf(m, t, flip) {
    const [a, b, c] = t;
    const ux = m.x[b] - m.x[a], uy = m.y[b] - m.y[a], uz = m.z[b] - m.z[a];
    const vx = m.x[c] - m.x[a], vy = m.y[c] - m.y[a], vz = m.z[c] - m.z[a];
    let [nx, ny, nz] = norm([uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]);
    if (flip) { nx = -nx; ny = -ny; nz = -nz; }
    return nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2] - LIGHT[2];
  }

  // ---------- The front page texture (a sketch of the real page above it) ----------
  function paintTexture() {
    const c = document.createElement('canvas');
    c.width = W * TEX;
    c.height = H * TEX;
    const g = c.getContext('2d');
    g.scale(TEX, TEX);
    const R = rng(7), ink = '#1b1b1b', red = '#b3261e', muted = '#55504a', M = 26;

    g.fillStyle = '#f3eee2';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(70,45,20,${R() * 0.07})`;
      g.fillRect(R() * W, R() * H, R() * 1.6, R() * 1.6);
    }
    const age = g.createRadialGradient(W / 2, H * 0.45, H * 0.28, W / 2, H / 2, H * 0.72);
    age.addColorStop(0, '#0000');
    age.addColorStop(1, 'rgba(156,122,74,.3)');
    g.fillStyle = age;
    g.fillRect(0, 0, W, H);

    const font = (f, color = ink, align = 'left') => { g.font = f; g.fillStyle = color; g.textAlign = align; };
    const rule = (y, h = 0.8, x0 = M, x1 = W - M) => { g.fillStyle = ink; g.fillRect(x0, y, x1 - x0, h); };
    const wrap = (s, x, y, w, lh, maxY) => {
      let line = '';
      for (const word of s.split(' ')) {
        const t = line ? line + ' ' + word : word;
        if (g.measureText(t).width > w && line) {
          g.fillText(line, x, y);
          line = word;
          y += lh;
          if (y > maxY) return y;
        } else line = t;
      }
      if (line) g.fillText(line, x, y);
      return y + lh;
    };
    const SC = '"Old Standard TT", Georgia, serif', HEAD = '"Playfair Display", Georgia, serif';

    font(`700 7.5px ${SC}`, muted); g.fillText('LATE EDITION', M, 24);
    font(`700 7.5px ${SC}`, muted, 'right'); g.fillText('HOW TO PLAY    CLASSIFIEDS    PLAY', W - M, 24);
    rule(30, 0.6);
    // ears
    g.strokeStyle = ink; g.lineWidth = 0.6;
    g.strokeRect(M, 44, 92, 50); g.strokeRect(W - M - 92, 44, 92, 50);
    font(`700 7px ${HEAD}`, ink, 'center'); g.fillText('WEATHER', M + 46, 54); g.fillText('EST. 2026', W - M - 46, 54);
    font(`6px ${SC}`, ink, 'center');
    wrap('80% chance of mind-reading. Light clues.', M + 46, 66, 82, 8, 90);
    wrap('Price: one clue. Prize: one circus ticket. Two readers or more.', W - M - 46, 66, 82, 8, 90);
    font(`50px UnifrakturMaguntia, "Old English Text MT", serif`, ink, 'center'); g.fillText('The Psychic Plane', W / 2, 88);
    font(`italic 8.5px ${SC}`, muted, 'center'); g.fillText('“All the clues that are fit to guess”', W / 2, 104);
    rule(114); rule(117);
    font(`700 7px ${SC}`); g.fillText('VOL. I · NO. 1', M + 2, 127);
    font(`700 7px ${SC}`, ink, 'center'); g.fillText('GAME NIGHT EDITION', W / 2, 127);
    font(`700 7px ${SC}`, ink, 'right'); g.fillText('FREE · FOR 2 OR MORE READERS', W - M - 2, 127);
    rule(132); rule(135);
    g.fillStyle = ink; g.fillRect(M, 141, 62, 12);
    font(`6.5px "Special Elite", monospace`, '#f3eee2', 'center'); g.fillText('STOP PRESS', M + 31, 149.5);
    font(`7.5px "Special Elite", monospace`); g.fillText('Psychic predicts own victory; nobody surprised.', M + 70, 150);
    rule(158, 0.6);

    // left column: the lead story
    const LW = 318;
    font(`700 7px ${SC}`, red); g.fillText('MIND-READING · EXCLUSIVE', M, 178);
    font(`900 27px ${HEAD}`);
    ['Local Friends Caught', 'Reading Each Other’s', 'Minds'].forEach((s, i) => g.fillText(s, M, 206 + i * 28));
    font(`italic 10px ${SC}`, muted);
    let y = wrap('Experts baffled as a single clue leads an entire group to the very same dot', M, 278, LW, 13, 320);
    rule(y - 4, 0.6, M, M + LW); rule(y + 9, 0.6, M, M + LW);
    font(`700 6.5px ${SC}`); g.fillText('BY OUR PARTY GAMES CORRESPONDENT · FILED 8:02 P.M.', M, y + 5);
    y += 16;
    g.fillStyle = '#f3eee2';
    window.PP.halftone(g, M, y, LW, LW * 4 / 11, 3.2);
    g.strokeStyle = ink; g.lineWidth = 0.6; g.strokeRect(M, y, LW, LW * 4 / 11);
    y += LW * 4 / 11 + 9;
    font(`6px ${SC}`, muted); g.fillText('Two readers, moments before a bullseye. (Staff photo)', M, y);
    y += 12;
    const story = 'A new party game is sweeping living rooms and video calls alike. Each round, one player, the psychic, is shown a secret point on a board marked with two pairs of opposites. The psychic may offer just one clue. The remaining players then mark, in secret, where they believe the point lies. When the target is revealed, the closest guesses earn the most points. It took thirty seconds to learn, said one player, and three hours to stop arguing about whether a goose is scary. ';
    const colW = (LW - 14) / 2;
    font(`900 26px ${HEAD}`, red); g.fillText('A', M, y + 17);
    font(`6.4px ${SC}`, '#2b2925');
    wrap(story.repeat(2), M + 18, y + 6, colW - 18, 8.2, y + 14);
    wrap(story.slice(120).repeat(2), M, y + 22.4, colW, 8.2, 640);
    wrap(story.slice(260).repeat(2), M + colW + 14, y + 6, colW, 8.2, 640);
    g.fillStyle = '#1b1b1b33'; g.fillRect(M + colW + 6.5, y, 0.6, 640 - y);
    // buttons
    g.fillStyle = ink; g.fillRect(M, 656, 102, 22);
    g.strokeStyle = ink; g.lineWidth = 1.2; g.strokeRect(M + 116, 656, 112, 22);
    font(`700 8px ${HEAD}`, '#f3eee2', 'center'); g.fillText('CREATE A ROOM', M + 51, 670);
    font(`700 8px ${HEAD}`, ink, 'center'); g.fillText('JOIN WITH A CODE', M + 172, 670);

    // right column: the puzzle coupon
    const RX = M + LW + 24, RW = W - M - RX;
    g.save();
    g.translate(RX + RW / 2, 330); g.rotate(0.012); g.translate(-(RX + RW / 2), -330);
    g.fillStyle = '#f8f4ea'; g.fillRect(RX, 170, RW, 330);
    g.setLineDash([4, 3]); g.lineWidth = 1.2; g.strokeStyle = ink; g.strokeRect(RX, 170, RW, 330); g.setLineDash([]);
    font(`700 9px ${HEAD}`, ink, 'center'); g.fillText('CONTEST ENTRY FORM', RX + RW / 2, 188);
    rule(193, 0.6, RX + 10, RX + RW - 10);
    font(`italic 7px ${SC}`, muted, 'center'); g.fillText('Ari, our resident psychic, offers this clue:', RX + RW / 2, 206);
    font(`900 12px ${HEAD}`, ink, 'center'); g.fillText('“A pug in a hot dog costume”', RX + RW / 2, 224);
    const B = RW - 56, bx = RX + 28, by = 250;
    font(`700 7px ${HEAD}`, ink, 'center'); g.fillText('FUNNY', RX + RW / 2, by - 7); g.fillText('UNFUNNY', RX + RW / 2, by + B + 13);
    g.fillStyle = '#fbf8f0'; g.fillRect(bx, by, B, B);
    g.lineWidth = 1.2; g.strokeRect(bx, by, B, B);
    g.setLineDash([2, 1.5]); g.lineWidth = 0.5; g.strokeStyle = '#1b1b1b88';
    g.beginPath(); g.moveTo(bx + B / 2, by + 4); g.lineTo(bx + B / 2, by + B - 4); g.moveTo(bx + 4, by + B / 2); g.lineTo(bx + B - 4, by + B / 2); g.stroke();
    g.setLineDash([]);
    g.fillStyle = ink; g.beginPath(); g.arc(bx + B / 2, by + B / 2, 3, 0, 7); g.fill();
    g.save(); g.translate(bx - 8, by + B / 2); g.rotate(-Math.PI / 2); font(`700 7px ${HEAD}`, ink, 'center'); g.fillText('UGLY', 0, 0); g.restore();
    g.save(); g.translate(bx + B + 8, by + B / 2); g.rotate(Math.PI / 2); font(`700 7px ${HEAD}`, ink, 'center'); g.fillText('CUTE', 0, 0); g.restore();
    g.fillStyle = ink; g.fillRect(RX + 12, by + B + 26, (RW - 34) / 2, 18);
    g.strokeRect(RX + 22 + (RW - 34) / 2, by + B + 26, (RW - 34) / 2, 18);
    g.restore();
    font(`7px "Special Elite", monospace`, '#f8f4ea', 'center'); g.fillText('✂', RX + 16, 173);

    // below the fold
    rule(694, 0.6);
    font(`700 7px ${SC}`, red, 'center'); g.fillText('RULES OF PLAY', W / 2, 716);
    font(`900 15px ${HEAD}`, ink, 'center'); g.fillText('How the Game Is Played', W / 2, 734);
    const cw = (W - 2 * M - 40) / 3;
    ['I. The Psychic Takes a Peek', 'II. A Single Clue Is Given', 'III. Readers Place Their Marks'].forEach((h, i) => {
      const x = M + i * (cw + 20);
      font(`700 8.5px ${HEAD}`); g.fillText(h, x, 754);
      font(`6.4px ${SC}`, '#2b2925'); wrap(story.slice(i * 90), x, 766, cw, 8.2, 790);
      if (i) { g.fillStyle = '#1b1b1b55'; g.fillRect(x - 10, 746, 0.6, 50); }
    });
    return { canvas: c, g };
  }

  // The back of the sheet: "page 2", printed a little paler, seen on the outside of the ball.
  function paintBack() {
    const c = document.createElement('canvas');
    c.width = W * 1.5;
    c.height = H * 1.5;
    const g = c.getContext('2d');
    g.scale(1.5, 1.5);
    const R = rng(21), ink = '#3a3530', red = '#a8473f', M = 26;
    const SC = '"Old Standard TT", Georgia, serif', HEAD = '"Playfair Display", Georgia, serif';
    g.fillStyle = '#ebe3cf';
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = `rgba(70,45,20,${R() * 0.08})`;
      g.fillRect(R() * W, R() * H, R() * 1.8, R() * 1.8);
    }
    const lines = (x, y, w, h, gap = 7) => {
      g.fillStyle = '#3a353055';
      for (let yy = y; yy < y + h; yy += gap) g.fillRect(x, yy, w * (0.7 + R() * 0.3), 2.2);
    };
    g.fillStyle = ink;
    g.font = `700 8px ${SC}`;
    g.fillText('2 · THE PSYCHIC PLANE', M, 26);
    g.textAlign = 'right';
    g.fillText('CLASSIFIEDS & PUZZLES', W - M, 26);
    g.textAlign = 'left';
    g.fillRect(M, 32, W - 2 * M, 1.2);
    g.font = `900 30px ${HEAD}`;
    g.fillText('Classifieds', M, 70);
    // ad grid
    for (let r = 0; r < 4; r++) {
      for (let col = 0; col < 3; col++) {
        const x = M + col * 120, y = 86 + r * 92;
        g.strokeStyle = ink;
        g.lineWidth = 0.8;
        g.strokeRect(x, y, 110, 84);
        g.font = `700 9px ${HEAD}`;
        g.fillStyle = ink;
        g.fillText(['WANTED', 'FOR SALE', 'LOST', 'FOUND', 'PERSONALS', 'NOTICE'][(r * 3 + col) % 6], x + 8, y + 16);
        lines(x + 8, y + 26, 94, 50);
      }
    }
    // crossword
    const cx = M + 372, cy = 86, cell = 19;
    g.font = `900 15px ${HEAD}`;
    g.fillStyle = ink;
    g.fillText('The Crossword', cx, 74);
    for (let i = 0; i < 9; i++) {
      for (let j = 0; j < 9; j++) {
        const black = (i * 7 + j * 3) % 5 === 0 && (i + j) % 2 === 0;
        g.fillStyle = black ? ink : '#f2ecdc';
        g.fillRect(cx + i * cell, cy + j * cell, cell, cell);
        g.strokeStyle = ink;
        g.lineWidth = 0.6;
        g.strokeRect(cx + i * cell, cy + j * cell, cell, cell);
      }
    }
    lines(cx, cy + 9 * cell + 12, 9 * cell, 150, 8);
    // horoscopes and a big display ad
    g.fillStyle = ink;
    g.font = `900 20px ${HEAD}`;
    g.fillText('Your Stars, Read For You', M, 476);
    for (let col = 0; col < 3; col++) lines(M + col * 186, 490, 172, 150, 8);
    g.strokeStyle = red;
    g.lineWidth = 3;
    g.strokeRect(M, 660, W - 2 * M, 112);
    g.fillStyle = red;
    g.font = `900 34px ${HEAD}`;
    g.textAlign = 'center';
    g.fillText('Can You Read Minds?', W / 2, 712);
    g.font = `italic 13px ${SC}`;
    g.fillText('Find out tonight. Rooms open now.', W / 2, 742);
    return { canvas: c };
  }

  // The Daily Poll seal, painted from the real one (.daily-seal: same 200-unit drawing, colours,
  // fonts and words), so the seal stamped on during the intro is the seal the page then shows.
  const sealEl = document.querySelector('.daily-seal');
  function sealStyle(sel) {
    const el = sealEl?.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      fill: cs.fill, stroke: cs.stroke, width: parseFloat(cs.strokeWidth) || 1,
      dash: cs.strokeDasharray && cs.strokeDasharray !== 'none' ? cs.strokeDasharray.split(/[ ,]+/).map(parseFloat) : [],
      font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, spacing: cs.letterSpacing,
      text: el.textContent,
    };
  }
  let SEAL = null;
  function readSeal() {
    if (!sealEl) return;
    SEAL = {
      burst: new Path2D(sealEl.querySelector('.seal-burst')?.getAttribute('d') || ''),
      b: sealStyle('.seal-burst'), face: sealStyle('.seal-face'), ring: sealStyle('.seal-ring:not(.thin)'),
      thin: sealStyle('.seal-ring.thin'), arc: sealStyle('.seal-arc:not(.seal-bot)'), bot: sealStyle('.seal-bot'),
      the: sealStyle('.seal-the'), big: sealStyle('.seal-big'),
      // The page draws an ink contour round the seal (ink.css: four drop-shadows of --c-out):
      // the same width, in the seal's 200-unit drawing.
      ink: getComputedStyle(root).getPropertyValue('--ink').trim() || '#3b2b22',
      out: (2 * (parseFloat(getComputedStyle(sealEl).getPropertyValue('--c-out')) || 0) * 200) / (sealEl.offsetWidth || 200),
    };
    for (const k of ['arc', 'bot', 'the', 'big']) if (SEAL[k]) document.fonts?.load(SEAL[k].font).catch(() => {});
  }
  // Text along a circle, centred on the top (up = true) or the bottom, upright as an SVG textPath sets it.
  function arcText(g, st, r, up) {
    if (!st) return;
    g.font = st.font;
    g.letterSpacing = st.spacing === 'normal' ? '0px' : st.spacing;
    g.fillStyle = st.fill;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const chars = [...st.text], ws = chars.map(ch => g.measureText(ch).width);
    let a = (up ? -Math.PI / 2 : Math.PI / 2) + (up ? -1 : 1) * ws.reduce((x, y) => x + y, 0) / 2 / r;
    chars.forEach((ch, i) => {
      a += (up ? 1 : -1) * ws[i] / 2 / r;
      g.save();
      g.translate(100 + r * Math.cos(a), 100 + r * Math.sin(a));
      g.rotate(up ? a + Math.PI / 2 : a - Math.PI / 2);
      g.fillText(ch, 0, 0);
      g.restore();
      a += (up ? 1 : -1) * ws[i] / 2 / r;
    });
  }
  function drawStamp(g, x, y, s, rot, alpha) {
    if (!SEAL) return;
    g.save();
    g.translate(x, y);
    g.rotate(rot + (9 * Math.PI) / 180); // the seal sits at 9deg on the bill
    g.scale(s, s);
    g.translate(-100, -100);
    g.globalAlpha = alpha;
    // (no SVG filter here: a canvas url() filter is drawn on the CPU and stalled the hand-off)
    if (SEAL.out) {
      g.lineJoin = 'round';
      g.lineWidth = SEAL.out;
      g.strokeStyle = SEAL.ink;
      g.stroke(SEAL.burst);
    }
    g.fillStyle = SEAL.b?.fill || '#b04a38';
    g.fill(SEAL.burst);
    const circle = (st, r, fill) => {
      if (!st) return;
      g.beginPath();
      g.arc(100, 100, r, 0, Math.PI * 2);
      if (fill) { g.fillStyle = st.fill; g.fill(); return; }
      g.setLineDash(st.dash);
      g.lineWidth = st.width;
      g.strokeStyle = st.stroke;
      g.stroke();
      g.setLineDash([]);
    };
    circle(SEAL.face, 80, true);
    circle(SEAL.ring, 74);
    circle(SEAL.thin, 52);
    arcText(g, SEAL.arc, 62, true);
    arcText(g, SEAL.bot, 70, false);
    for (const [st, y] of [[SEAL.the, 88], [SEAL.big, 126]]) {
      if (!st) continue;
      g.font = st.font;
      g.letterSpacing = st.spacing === 'normal' ? '0px' : st.spacing;
      g.fillStyle = st.fill;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.fillText(st.text, 100, y);
    }
    g.letterSpacing = '0px';
    g.restore();
  }

  function bakeStamp(tex) {
    drawStamp(tex.g, STAMP.x, STAMP.y, STAMP.s, 0, 1);
    root.classList.add('seal-baked'); // the page's seal is already on the paper: no entrance of its own
  }

  // ---------- Creases on the real page (drawn in every mode, it's cheap) ----------
  function creaseImage() {
    const m = buildMesh(18, 24);
    deform(m, 1);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    g.filter = 'blur(2px)'; // soften the facet edges into creases
    for (const t of m.tris) {
      const s = shadeOf(m, t, false);
      const v = Math.round(255 - Math.max(0, -s) * 650);
      if (v > 250) continue;
      g.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
      g.beginPath();
      t.forEach((k, i) => g[i ? 'lineTo' : 'moveTo'](m.lx[k] + W / 2, m.ly[k] + H / 2));
      g.closePath();
      g.fill();
    }
    g.filter = 'none';
    const fold = g.createLinearGradient(0, H / 2 - 10, 0, H / 2 + 10); // where it was folded in half
    fold.addColorStop(0, '#fff0');
    fold.addColorStop(0.5, '#00000026');
    fold.addColorStop(1, '#fff0');
    g.fillStyle = fold;
    g.fillRect(0, H / 2 - 10, W, 20);
    return c.toDataURL();
  }

  const creases = document.querySelector('.creases');
  if (creases) creases.style.backgroundImage = `url(${creaseImage()})`;

  const stage = document.getElementById('intro');
  if (MODE !== 'full') {
    stage?.remove();
    return;
  }

  // ---------- Sound: paper crinkles and thuds from filtered noise ----------
  let noiseBuf = null;
  function audioReady() {
    if (!soundOn || !navigator.userActivation?.hasBeenActive) return null;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (!noiseBuf) {
        noiseBuf = audio.createBuffer(1, audio.sampleRate * 0.6, audio.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      return audio;
    } catch (e) { return null; }
  }
  function crinkle(dur = 0.3, vol = 0.35) {
    const a = audioReady();
    if (!a) return;
    for (let i = 0; i < 16; i++) {
      const src = a.createBufferSource(), bp = a.createBiquadFilter(), gain = a.createGain();
      const at = a.currentTime + Math.random() * dur, len = 0.008 + Math.random() * 0.04;
      src.buffer = noiseBuf;
      bp.type = 'bandpass';
      bp.frequency.value = 1500 + Math.random() * 5000;
      bp.Q.value = 0.8;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(vol * (0.3 + Math.random() * 0.7), at + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + len);
      src.connect(bp).connect(gain).connect(a.destination);
      src.start(at, Math.random() * 0.5, len + 0.02);
    }
  }
  function thud(vol = 0.5) {
    const a = audioReady();
    if (!a) return;
    const osc = a.createOscillator(), gain = a.createGain(), t = a.currentTime;
    osc.frequency.setValueAtTime(130, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.16);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(gain).connect(a.destination);
    osc.start(t);
    osc.stop(t + 0.25);
    crinkle(0.06, vol * 0.5);
  }


  // ---------- Stage ----------
  stage.style.animation = 'none';
  scrollTo(0, 0);
  const canvas = stage.querySelector('.intro-canvas');
  const ctx = canvas.getContext('2d');
  const filmCanvas = stage.querySelector('.intro-film');
  const fctx = filmCanvas.getContext('2d');
  const dark = stage.querySelector('.intro-dark');
  const grain = stage.querySelector('.intro-grain');
  const hint = stage.querySelector('.intro-hint');
  // Film layers settle to the page's own (weaker) film look; the desk props fade out entirely.
  const dimmed = [...stage.querySelectorAll('.intro-vignette, .intro-tint, .intro-grain, .intro-film, .props')];
  const sheet = document.querySelector('.sheet');
  let vw, vh, dpr, baseS;
  function resize() {
    vw = stage.clientWidth; // not innerWidth: the page keeps a gutter for its scrollbar
    vh = stage.clientHeight;
    dpr = Math.min(root.classList.contains('lite') ? 1 : 1.5, devicePixelRatio || 1); // ~860 textured triangles a frame: fewer pixels keep it smooth
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    filmCanvas.width = vw;
    filmCanvas.height = vh;
    baseS = Math.min((vh * 0.8) / H, (vw * 0.88) / W);
  }
  resize();
  addEventListener('resize', resize);

  const mesh = vw < 700 ? buildMesh(12, 16) : buildMesh(18, 24);
  let tex = null, back = null;

  // Timeline (seconds of story time; SPEED plays it faster than real time). The ball rests on the
  // desk for a moment, or until a tap, then opens in one continuous unfold.
  const SPEED = 1.5;
  const UNFOLD = 1.2; // story seconds from ball to flat sheet
  const tl = {};
  function scheduleUnfold(at) {
    tl.unfold = at;
    tl.jerks = [0, 0.3, 0.62, 0.95].map(d => at + d); // crinkle sounds while it opens
    tl.stamp = at + UNFOLD + 0.2;
    tl.handoff = at + UNFOLD + 0.55;
    tl.end = at + UNFOLD + 1.35;
  }
  const LAND = [1.0, 1.26, 1.43, 1.53]; // ball contacts with the desk
  scheduleUnfold(1.95);
  const storyTime = (now) => ((now - start) / 1000) * SPEED;

  const fired = new Set();
  const once = (key, fn) => { if (!fired.has(key)) { fired.add(key); fn(); } };

  // State of everything at time t (quantized to 12 fps until the hand-off).
  function stateAt(t) {
    const s = { visible: true, P: 1, h: 0, x: 0, y: 0, rx: 0, ry: 0, rz: -0.03, zoom: 1, light: 1, lift: 0 };
    s.light = t < 0.12 ? 0 : t < 0.2 ? 0.7 : t < 0.27 ? 0.15 : 1; // the lamp clicks on
    const t0 = 0.42;
    if (t < t0) { s.visible = false; return s; }
    if (t < LAND[3] + 0.1) {
      const k = easeOut(clamp01((t - t0) / (LAND[2] - t0)));
      s.x = lerp(vw * 0.75, 0, k);
      s.y = lerp(-vh * 0.42, 0, k);
      if (t < LAND[0]) s.h = 1.7 * (1 - Math.pow((t - t0) / (LAND[0] - t0), 2));
      else {
        const peaks = [0.32, 0.11, 0.035];
        for (let i = 0; i < 3; i++) {
          if (t >= LAND[i] && t < LAND[i + 1]) {
            const u = (t - LAND[i]) / (LAND[i + 1] - LAND[i]);
            s.h = peaks[i] * 4 * u * (1 - u);
          }
        }
      }
    }
    const spin = 1 - easeOut(clamp01((t - t0) / (LAND[3] - t0)));
    s.rx = spin * 5.2;
    s.ry = spin * -3.4;
    s.rz = -0.03 + spin * 7.5;
    // Unfold in one continuous motion: it gathers pace, opens, and eases flat.
    let P = 0;
    if (t >= tl.unfold) P = 0.015 + 0.985 * easeInOut(clamp01((t - tl.unfold) / UNFOLD));
    if (t < tl.unfold && t > LAND[3]) { // resting ball, rocking a little
      s.rz += Math.sin(t * 9) * 0.03;
      P = 0.015 + 0.012 * Math.sin(t * 13);
    }
    s.P = Math.min(1, P);
    if (s.P < 1 && t >= tl.unfold) s.rz += (1 - s.P) * 0.25 * Math.sin(t * 3);
    if (t >= tl.handoff) {
      // The camera settles onto the page and the lights come up.
      const k = easeInOut(clamp01((t - tl.handoff) / (tl.end - tl.handoff)));
      const r = sheet.getBoundingClientRect();
      const targetS = r.width / W;
      s.x = lerp(0, r.left + r.width / 2 - vw / 2, k);
      s.y = lerp(0, r.top + (H * targetS) / 2 - vh / 2, k);
      s.zoom = lerp(1, targetS / baseS, k);
      s.rz = lerp(-0.03, 0, k);
      s.lift = k;
    }
    return s;
  }

  // Affine map from a texture triangle (u, v in pixels) onto a screen triangle.
  function mapTri(img, x0, y0, x1, y1, x2, y2, u0, v0, u1, v1, u2, v2) {
    const den = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
    ctx.transform(
      (x0 * (v1 - v2) + x1 * (v2 - v0) + x2 * (v0 - v1)) / den,
      (y0 * (v1 - v2) + y1 * (v2 - v0) + y2 * (v0 - v1)) / den,
      (x0 * (u2 - u1) + x1 * (u0 - u2) + x2 * (u1 - u0)) / den,
      (y0 * (u2 - u1) + y1 * (u0 - u2) + y2 * (u1 - u0)) / den,
      (x0 * (u1 * v2 - u2 * v1) + x1 * (u2 * v0 - u0 * v2) + x2 * (u0 * v1 - u1 * v0)) / den,
      (y0 * (u1 * v2 - u2 * v1) + y1 * (u2 * v0 - u0 * v2) + y2 * (u0 * v1 - u1 * v0)) / den,
    );
    ctx.drawImage(img, 0, 0);
  }

  // The crumpled ball, drawn flat like the page's art: a lumpy cream shape with a thick ink
  // outline, one shadow tone and a few crease strokes. It stands in for the 3D sheet until the
  // sheet starts to open. Shape and creases are fixed (seeded), so it reads as one drawn object.
  const BALL = (() => {
    // Rim: corners alternate out and in, so the outline is angular like crushed paper.
    const R = rng(31), n = 16, rim = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (R() - 0.5) * 0.22;
      rim.push([a, (i % 2 ? 0.84 : 0.98) + (R() - 0.5) * 0.1]);
    }
    // Creases: zigzag folds running in from the rim, each a polyline of [angle, radius] points.
    const creases = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + R() * 0.6;
      const pts = [[a, 0.95]];
      let ang = a, rad = 0.95;
      for (let j = 0; j < 3; j++) {
        rad -= 0.18 + R() * 0.12;
        ang += (j % 2 ? 1 : -1) * (0.25 + R() * 0.3);
        pts.push([ang, Math.max(0.08, rad)]);
      }
      creases.push(pts);
    }
    // Scraps of print on the outside: short grey rules.
    const print = [];
    for (let i = 0; i < 5; i++) print.push([R() * Math.PI * 2, 0.3 + R() * 0.45, 0.12 + R() * 0.12]);
    return { rim, creases, print };
  })();

  // The painted ball (img/ink/paper-ball.webp, 512 px, the ball's radius is ~220 px of it).
  // Until it has loaded, the line-drawn ball below stands in.
  const ballImg = new Image();
  ballImg.src = '/img/ink/paper-ball.webp';

  function drawCartoonBall(cx, cy, r, rot, alpha) {
    if (ballImg.complete && ballImg.naturalWidth) {
      const size = 512 * (r / 220);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.drawImage(ballImg, -size / 2, -size / 2, size, size);
      ctx.restore();
      return;
    }
    const pt = (a, k) => [cx + Math.cos(a + rot) * r * k, cy + Math.sin(a + rot) * r * k];
    const shape = (scale, dx = 0, dy = 0) => {
      const P = BALL.rim.map(([a, k]) => { const [x, y] = pt(a, k * scale); return [x + dx, y + dy]; });
      ctx.beginPath();
      P.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, y));
      ctx.closePath();
    };
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineJoin = ctx.lineCap = 'round';
    // One flat shadow tone: fill the shape with it, then paint the lit part (the same shape,
    // nudged toward the lamp at the upper left) back over it, leaving a crescent lower right.
    ctx.save();
    shape(1);
    ctx.fillStyle = '#d4b98a';
    ctx.fill();
    ctx.clip();
    shape(0.97, -r * 0.2, -r * 0.24);
    ctx.fillStyle = '#f2e6c8';
    ctx.fill();
    ctx.restore();
    // Print scraps, then the creases as zigzag ink folds, plus a scrap of red print in a fold.
    ctx.strokeStyle = '#8a7a66';
    ctx.lineWidth = Math.max(1, r * 0.025);
    for (const [a, k, len] of BALL.print) {
      const [x0, y0] = pt(a, k), dx = Math.cos(a + rot + 1.3) * r * len, dy = Math.sin(a + rot + 1.3) * r * len;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx, y0 + dy); ctx.stroke();
    }
    ctx.strokeStyle = '#3a2416';
    ctx.lineWidth = Math.max(1.2, r * 0.032);
    for (const pts of BALL.creases) {
      ctx.beginPath();
      pts.forEach(([a, k], i) => ctx[i ? 'lineTo' : 'moveTo'](...pt(a, k)));
      ctx.stroke();
    }
    ctx.strokeStyle = '#b3261e';
    ctx.lineWidth = Math.max(1.5, r * 0.05);
    { const [x0, y0] = pt(2.2, 0.35), [x1, y1] = pt(2.5, 0.5); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
    // A highlight tick on the lit side, then the outline.
    ctx.strokeStyle = '#fffaf0';
    ctx.lineWidth = Math.max(1.5, r * 0.045);
    { const [x0, y0] = pt(3.75 - rot, 0.62), [x1, y1] = pt(4.15 - rot, 0.66); ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }
    shape(1);
    ctx.strokeStyle = '#3a2416';
    ctx.lineWidth = Math.max(2, r * 0.065);
    ctx.stroke();
    ctx.restore();
  }

  function render(t, frame) {
    const s = stateAt(t);
    const R = rng(frame * 7919 + 1);
    const steady = 1 - s.lift; // the stop-motion wobble dies down as the camera settles
    let jx, jy, jr;
    if (SMOOTH) {
      const k = t - tl.stamp - 0.15, hit = sealEl && k > 0 && k < 0.5 ? Math.exp(-k * 9) * 7 * steady : 0;
      jx = Math.sin(k * 70) * hit; jy = Math.cos(k * 55) * hit * 0.6; jr = 0;
      R(); R(); R(); R(); // keep the dust in step with the stop-motion version
      dark.style.opacity = (1 - s.light) * 0.95 * steady;
    } else {
      const shakeAmp = (sealEl && t >= tl.stamp + 0.15 && t < tl.stamp + 0.32 ? 6 : 1.4) * steady;
      jx = (R() - 0.5) * 2 * shakeAmp; jy = (R() - 0.5) * 2 * shakeAmp; jr = (R() - 0.5) * 0.006 * steady;
      dark.style.opacity = ((1 - s.light) * 0.95 + R() * 0.08) * steady;
    }
    grain.style.transform = `translate(${(R() * 80) | 0}px, ${(R() * 80) | 0}px)`;
    for (const el of dimmed) el.style.opacity = lerp(1, +(el.dataset.settle || 0), s.lift);
    fctx.clearRect(0, 0, vw, vh);
    window.PP.dust(fctx, vw, vh, R, 1);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    if (!s.visible || !tex) return;

    deform(mesh, s.P, s.lift);
    rotate(mesh, s.rx, s.ry, s.rz + jr);
    const S = baseS * s.zoom * (1 + s.h * 0.45), f = 1800;
    const CX = vw / 2 + s.x + jx, CY = vh / 2 + s.y + jy;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let k = 0; k < mesh.n; k++) {
      const p = f / (f - mesh.z[k]);
      const x = CX + mesh.x[k] * S * p, y = CY + mesh.y[k] * S * p;
      mesh.sx[k] = x; mesh.sy[k] = y;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }

    // Soft shadow on the desk, further away the higher the paper is.
    const bw = maxX - minX, bh = maxY - minY, far = 10000;
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${(0.62 - s.h * 0.2) * steady})`;
    ctx.shadowBlur = (10 + s.h * 40 + (1 - s.P) * 8) * dpr;
    ctx.shadowOffsetX = (far + 6 + s.h * 70) * dpr;
    ctx.shadowOffsetY = (9 + s.h * 90) * dpr;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    const rad = lerp(Math.min(bw, bh) / 2, 2, s.P);
    if (ctx.roundRect) ctx.roundRect(minX - far + bw * 0.04, minY + bh * 0.04, bw * 0.92, bh * 0.92, rad);
    else ctx.ellipse(minX - far + bw / 2, minY + bh / 2, bw * 0.46, bh * 0.46, 0, 0, 7);
    ctx.fill();
    ctx.restore();

    // Painter's sort, back to front.
    const { tris, order, depth } = mesh;
    for (let i = 0; i < tris.length; i++) {
      const [a, b, c] = tris[i];
      depth[i] = mesh.z[a] + mesh.z[b] + mesh.z[c];
    }
    order.sort((i, j) => depth[i] - depth[j]);

    const img = tex.canvas, tw = img.width, th = img.height;
    const bimg = back.canvas, bw2 = bimg.width, bh2 = bimg.height;
    const { u, v, band, nbr } = mesh;
    // Cartoon shading: each facet is lit, plain or in shadow (three flat tones, no gradient), and
    // ink runs along the ball's outline and wherever the tone or facing changes. The crease ink
    // fades out as the sheet opens; the outline goes once the camera settles on the page.
    const creaseInk = clamp01(1 - s.P * 2.2), edgeInk = clamp01(1 - s.P * 1.6) * steady;
    for (let i = 0; i < tris.length; i++) {
      const [a, b, c] = tris[i];
      const area = (mesh.sx[b] - mesh.sx[a]) * (mesh.sy[c] - mesh.sy[a]) - (mesh.sy[b] - mesh.sy[a]) * (mesh.sx[c] - mesh.sx[a]);
      mesh.front[i] = area > 0 ? 1 : 0;
      const sh = s.lift >= 1 ? 0 : shadeOf(mesh, tris[i], area <= 0);
      band[i] = sh > 0.1 ? 1 : sh < -0.07 ? -1 : 0;
    }
    ctx.lineJoin = ctx.lineCap = 'round';
    // While it is still a ball the painted ball stands in for the sheet. As it opens the ball
    // swells and fades, and the sheet fades in only once it is past its spiky half-open shapes,
    // so the paper seems to burst out of the ball.
    const ballA = 1 - clamp01((s.P - 0.12) / 0.2);
    const meshA = clamp01((s.P - 0.16) / 0.14);
    const ballR = R0 * 1.12 * S * (1 + clamp01(s.P - 0.02) * 2.2);
    ctx.globalAlpha = meshA;
    if (meshA > 0) for (const i of order) {
      const [a, b, c] = tris[i];
      const x0 = mesh.sx[a], y0 = mesh.sy[a], x1 = mesh.sx[b], y1 = mesh.sy[b], x2 = mesh.sx[c], y2 = mesh.sy[c];
      const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (Math.abs(area) < 0.05) continue;
      const front = area > 0;
      const shade = band[i] * 0.3 * Math.pow(1 - s.P, 4); // flat tones only while it's a ball
      // Grow the clip a hair past each edge so facets don't show seams.
      const mx = (x0 + x1 + x2) / 3, my = (y0 + y1 + y2) / 3, grow = 0.8;
      const out = (x, y) => {
        const dx = x - mx, dy = y - my, l = Math.hypot(dx, dy) || 1;
        return [x + (dx / l) * grow, y + (dy / l) * grow];
      };
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(...out(x0, y0));
      ctx.lineTo(...out(x1, y1));
      ctx.lineTo(...out(x2, y2));
      ctx.closePath();
      ctx.clip();
      if (front) mapTri(img, x0, y0, x1, y1, x2, y2, u[a] * tw, v[a] * th, u[b] * tw, v[b] * th, u[c] * tw, v[c] * th);
      else mapTri(bimg, x0, y0, x1, y1, x2, y2, (1 - u[a]) * bw2, v[a] * bh2, (1 - u[b]) * bw2, v[b] * bh2, (1 - u[c]) * bw2, v[c] * bh2);
      if (shade > 0.01) {
        ctx.fillStyle = `rgba(255,248,232,${shade * 1.6})`;
        ctx.fill();
      } else if (shade < -0.01) {
        ctx.fillStyle = `rgba(92,52,30,${-shade * 1.9})`;
        ctx.fill();
      }
      ctx.restore();
      // Ink on this facet's edges, drawn in painter's order so nearer facets cover it.
      if (edgeInk > 0.01 || creaseInk > 0.01) {
        const px = [x0, x1, x2], py = [y0, y1, y2];
        for (let e = 0; e < 3; e++) {
          const o = nbr[i * 3 + e];
          // The sheet's border is the ball's outline; inside, only the strong folds get a line
          // (lit against shadow, or where the paper turns over).
          const outline = o < 0;
          const fold = !outline && (mesh.front[o] !== mesh.front[i] || Math.abs(band[o] - band[i]) > 1);
          const alpha = outline ? edgeInk : fold ? creaseInk * 0.75 : 0;
          if (alpha < 0.01) continue;
          ctx.strokeStyle = `rgba(58,36,22,${alpha})`;
          ctx.lineWidth = outline ? 2.4 : 1.3;
          ctx.beginPath();
          ctx.moveTo(px[e], py[e]);
          ctx.lineTo(px[(e + 1) % 3], py[(e + 1) % 3]);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
    if (ballA > 0.01) drawCartoonBall(CX, CY, ballR, s.rz + s.rx * 0.3, ballA);

    // The stamp coming down, before it is baked into the paper.
    if (sealEl && t >= tl.stamp && t < tl.stamp + 0.17) { // only if the page has a stamp
      const k = clamp01((t - tl.stamp) / 0.17);
      const lx = STAMP.x - W / 2, ly = STAMP.y - H / 2, cs = Math.cos(s.rz), sn = Math.sin(s.rz);
      const px = CX + (lx * cs - ly * sn) * S, py = CY + (lx * sn + ly * cs) * S;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.5)';
      ctx.shadowBlur = 20 * dpr * (1 - k);
      ctx.shadowOffsetY = 30 * dpr * (1 - k);
      drawStamp(ctx, px, py, S * STAMP.s * lerp(2.6, 1.05, k), s.rz, lerp(0.35, 0.95, k));
      ctx.restore();
    }
  }

  function events(t) {
    if (t >= 0.12) once('lamp', () => crinkle(0.02, 0.15));
    LAND.slice(0, 3).forEach((at, i) => { if (t >= at) once('land' + i, () => thud(0.5 / (i + 1))); });
    // The "tap to open" hint only when the ball rests long enough to read it.
    if (t >= LAND[3] + 0.12 && t < tl.unfold - 0.5) once('hint', () => hint.classList.add('show'));
    if (t >= tl.unfold) once('hint-off', () => hint.classList.remove('show'));
    tl.jerks.forEach((at, i) => { if (t >= at) once('jerk' + i, () => crinkle(0.28, 0.38 - i * 0.05)); });
    if (sealEl && t >= tl.stamp + 0.17) once('bake', () => { bakeStamp(tex); thud(0.7); });
  }

  // ---------- Loop ----------
  // ?t=2.6 freezes the intro at 2.6 s, for inspecting a single frame.
  const FREEZE = parseFloat(new URLSearchParams(location.search).get('t'));
  let start = null, last = -1, done = false;
  function tick(now) {
    if (done) return;
    if (start === null) start = now;
    if (FREEZE >= 0) {
      for (let s = 0; s <= FREEZE; s += 1 / 12) events(s);
      return render(FREEZE >= tl.handoff ? FREEZE : Math.floor(FREEZE * 12) / 12, 1);
    }
    const t = storyTime(now);
    if (t >= tl.handoff || SMOOTH) {
      // The camera move runs at the display's full frame rate, so it glides (smooth pages: all of it).
      events(t);
      render(Math.min(t, tl.end), Math.floor(t * 12));
    } else {
      const frame = Math.floor(t * 12);
      if (frame !== last) {
        last = frame;
        events(frame / 12);
        render(frame / 12, frame);
      }
    }
    if (t >= tl.end) finish();
    else requestAnimationFrame(tick);
  }

  function finish(skipped) {
    if (done) return;
    done = true;
    root.classList.remove('intro-on');
    if ('scrollRestoration' in history) history.scrollRestoration = 'auto';
    // After a full run the canvas already matches the page, so it can dissolve quickly.
    stage.classList.add(skipped ? 'fading' : 'handing-off');
    setTimeout(() => stage.remove(), 450);
    document.dispatchEvent(new Event('intro:done'));
  }

  // A tap or a key opens the paper now (and unlocks sound) instead of cutting the intro short;
  // once it is opening, it plays out. Only the Skip button skips.
  function openNow() {
    const t = start === null ? 0 : storyTime(performance.now());
    if (t < tl.unfold) scheduleUnfold(Math.max(t + 0.05, LAND[3] + 0.08));
  }
  stage.addEventListener('click', e => {
    if (e.target.closest('.intro-skip')) return finish(true);
    openNow();
  });
  addEventListener('keydown', e => {
    if (done || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest?.('.intro-skip') && (e.key === 'Enter' || e.key === ' ')) return; // the button's own click skips
    openNow();
  });

  // The front of the sheet is a snapshot of the real page, so the hand-off lines up exactly.
  function snapshot() {
    if (!window.html2canvas) return Promise.resolve(null);
    const w = sheet.offsetWidth;
    const labels = [...document.querySelectorAll('.axis-label.left, .axis-label.right')].map(el => [el.offsetWidth, el.offsetHeight]);
    return html2canvas(sheet, {
      width: w,
      height: Math.round((w * H) / W),
      scale: Math.max(1.5, dpr),
      logging: false,
      backgroundColor: getComputedStyle(sheet).backgroundColor || '#f3eee2',
      // The Daily Poll seal stays hidden until the intro ends, so it has no place in the snapshot.
      // (Keep scale at 1.5 or more: at 1, html2canvas drops the sheet's background in places.)
      ignoreElements: el => el.id === 'intro' || el.classList?.contains('creases') || el.classList?.contains('daily-seal'),
      onclone: doc => patchClone(doc, labels),
    }).then(c => paperEdge(c, w).then(() => {
      const g = c.getContext('2d');
      g.setTransform(c.width / W, 0, 0, c.height / H, 0, 0);
      return { canvas: c, g };
    }));
  }

  // The sheet's torn edge (-webkit-mask-box-image) and its ink contour (border-image on ::after)
  // are not drawn by html2canvas: cut and outline the snapshot the same way, as a 9-slice with
  // "round" tiling, so the paper that lands is the same shape as the page.
  function loadImg(url) {
    return new Promise(res => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = url;
    });
  }
  function nineSlice(g, im, w, h, slice, b, fill) {
    const sw = im.naturalWidth || im.width, sh = im.naturalHeight || im.height;
    const mw = sw - 2 * slice, mh = sh - 2 * slice, k = b / slice;
    const nx = Math.max(1, Math.round((w - 2 * b) / (mw * k))), tx = (w - 2 * b) / nx;
    const ny = Math.max(1, Math.round((h - 2 * b) / (mh * k))), ty = (h - 2 * b) / ny;
    const d = (sx, sy, sW, sH, dx, dy, dW, dH) => g.drawImage(im, sx, sy, sW, sH, dx, dy, dW, dH);
    d(0, 0, slice, slice, 0, 0, b, b);
    d(sw - slice, 0, slice, slice, w - b, 0, b, b);
    d(0, sh - slice, slice, slice, 0, h - b, b, b);
    d(sw - slice, sh - slice, slice, slice, w - b, h - b, b, b);
    for (let i = 0; i < nx; i++) {
      d(slice, 0, mw, slice, b + i * tx, 0, tx, b);
      d(slice, sh - slice, mw, slice, b + i * tx, h - b, tx, b);
    }
    for (let i = 0; i < ny; i++) {
      d(0, slice, slice, mh, 0, b + i * ty, b, ty);
      d(sw - slice, slice, slice, mh, w - b, b + i * ty, b, ty);
    }
    if (fill) d(slice, slice, mw, mh, b, b, w - 2 * b, h - 2 * b);
  }
  function paperEdge(c, w) {
    const cs = getComputedStyle(root);
    const url = v => (v.match(/url\(\s*["']?([^"')]+)/) || [])[1];
    const maskUrl = url(cs.getPropertyValue('--paper-mask')), lineUrl = url(cs.getPropertyValue('--paper-line'));
    if (!maskUrl && !lineUrl) return Promise.resolve();
    const b = parseFloat(getComputedStyle(sheet, '::after').borderTopWidth) || 60;
    const h = sheet.offsetHeight, k = c.width / w;
    return Promise.all([maskUrl && loadImg(maskUrl), lineUrl && loadImg(lineUrl)]).then(([mask, line]) => {
      const g = c.getContext('2d');
      g.save();
      g.setTransform(k, 0, 0, k, 0, 0);
      if (mask) {
        const m = document.createElement('canvas');
        m.width = c.width; m.height = c.height;
        const mg = m.getContext('2d');
        mg.setTransform(k, 0, 0, k, 0, 0);
        nineSlice(mg, mask, w, h, 60, b, true);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(m, 0, 0);
        g.globalCompositeOperation = 'source-over';
        g.setTransform(k, 0, 0, k, 0, 0);
      }
      if (line) nineSlice(g, line, w, h, 60, b, false);
      g.restore();
    });
  }

  // The sunburst is a conic gradient, which html2canvas skips: paint the same wedges as an SVG.
  function raysImage(el) {
    const bg = getComputedStyle(el).backgroundImage;
    // Chrome reports each stop on its own ("c 0deg, c 7.5deg"): a wedge runs between two stops
    // of the same colour.
    const list = [];
    for (const [, col, a, b] of bg.matchAll(/(rgba?\([^)]*\)|#[0-9a-f]{3,8}|transparent)\s+([\d.]+)deg(?:\s+([\d.]+)deg)?/gi)) {
      list.push([col, +a]);
      if (b) list.push([col, +b]);
    }
    const stops = [];
    for (let i = 0; i + 1 < list.length; i++) if (list[i][0] === list[i + 1][0]) stops.push([, list[i][0], list[i][1], list[i + 1][1]]);
    if (!stops.length) return null;
    // Painted into a bitmap of the disc's own size (html2canvas mis-sizes SVG backgrounds).
    const size = Math.min(2400, Math.round(el.offsetWidth * 1.5)), c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d'), m = size / 2, deg = Math.PI / 180;
    g.beginPath();
    g.arc(m, m, m, 0, Math.PI * 2);
    g.clip();
    for (const [, col, a0, a1] of stops) {
      if (/^transparent$|,\s*0\)$|^#[0-9a-f]{6}00$/i.test(col)) continue;
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(m, m);
      g.arc(m, m, m * 1.5, (a0 - 90) * deg, (a1 - 90) * deg); // conic 0deg points up
      g.closePath();
      g.fill();
    }
    return `url("${c.toDataURL()}")`;
  }

  // html2canvas misses a few CSS features; patch its copy of the page so the snapshot matches.
  function patchClone(doc, labels) {
    // Sideways axis labels: rotate the text instead of using writing-mode, at the same size.
    doc.querySelectorAll('.axis-label.left, .axis-label.right').forEach((el, i) => {
      const [w, h] = labels[i];
      const text = el.textContent;
      Object.assign(el.style, { writingMode: 'horizontal-tb', transform: 'none', width: w + 'px', height: h + 'px', position: 'relative', padding: '0' });
      el.innerHTML = `<span style="position:absolute;left:50%;top:50%;white-space:nowrap;transform:translate(-50%,-50%) rotate(${el.classList.contains('left') ? -90 : 90}deg)"></span>`;
      el.firstChild.textContent = text;
    });
    // The drop cap (::first-letter is not supported).
    const p = doc.querySelector('.story p');
    const first = p?.firstChild;
    if (first?.nodeType === 3) {
      const cap = doc.createElement('span');
      cap.textContent = first.textContent[0];
      cap.style.cssText = 'float:left;font:900 3.7rem/0.82 "Playfair Display",Georgia,serif;padding:5px 8px 0 0;color:#b3261e';
      first.textContent = first.textContent.slice(1);
      p.insertBefore(cap, first);
    }
    // A tiny dot pattern renders as stripes: swap it for a plain wash. (Plain gradients are kept.)
    if (/repeating|url\(/.test(getComputedStyle(sheet).backgroundImage)) doc.querySelector('.sheet').style.backgroundImage = 'radial-gradient(ellipse at 50% 40%, #0000, #9c7a4a26 95%)';
    // The playbill's spotlight is a moved disc (the `translate` property is not supported): draw it at rest.
    const spot = doc.querySelector('.spot');
    if (spot) spot.style.cssText = 'inset:0;left:0;top:0;width:auto;aspect-ratio:auto;translate:none;transform:none;background:radial-gradient(circle min(34vw, 380px) at 50% 42%, #fff8e2e6, #fff8e200 72%)';
    // The sunburst: wedges as an image, and the centring `translate` as a transform.
    const rays = document.querySelector('.rays'), rayClone = doc.querySelector('.rays');
    const raysBg = rays && raysImage(rays);
    if (raysBg && rayClone) {
      // Place the disc by pixels: html2canvas drops the centring translate and its transform.
      const pr = rays.offsetParent.getBoundingClientRect(), r = rays.getBoundingClientRect(), d = rays.offsetWidth;
      Object.assign(rayClone.style, {
        backgroundImage: raysBg, backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat',
        translate: 'none', rotate: 'none', transform: 'none', animation: 'none', margin: '0',
        left: `${r.left + r.width / 2 - d / 2 - pr.left}px`, top: `${r.top + r.height / 2 - d / 2 - pr.top}px`, width: `${d}px`, height: `${d}px`,
      });
    }
    // The hand-drawn rules under the menu and the masthead are background images placed at the
    // bottom ("100%", "calc(100% - 7px)"), which html2canvas misplaces: pin them in pixels.
    for (const sel of ['.sheet > .topline', '.sheet > .masthead']) {
      const el = document.querySelector(sel), c = doc.querySelector(sel);
      if (!el || !c) continue;
      const h = el.offsetHeight;
      c.style.backgroundPosition = sel.endsWith('topline') ? `0 ${h - 18}px` : `0 ${h - 18}px, 0 ${h - 25}px`;
    }
    // The "Try demo" banner only arrives after the intro (it unfurls then), so it's not on this paper.
    const flagClone = doc.querySelector('.demo-flag-wrap');
    if (flagClone) flagClone.style.visibility = 'hidden';
    window.PP.patchClone?.(doc); // each variant can patch its own details
  }

  // Put the canvas stamp exactly where the page's stamp sits.
  function placeStamp() {
    if (!sealEl) return;
    readSeal();
    // offsetWidth is the seal's own size (its rect is larger, being turned); the centre is the same.
    const sr = sheet.getBoundingClientRect(), r = sealEl.getBoundingClientRect(), k = W / sr.width;
    STAMP.x = (r.left + r.width / 2 - sr.left) * k;
    STAMP.y = (r.top + r.height / 2 - sr.top) * k;
    STAMP.s = (sealEl.offsetWidth * k) / 200; // the seal is drawn 200 units wide
  }

  // Wait (briefly) for fonts and the snapshot, with the lamp still off, then roll.
  const wait = (ms, value) => new Promise(r => setTimeout(() => r(value), ms));
  const fonts = ['58px UnifrakturMaguntia', '900 27px "Playfair Display"', '700 8px "Playfair Display"',
    '7px "Old Standard TT"', 'italic 7px "Old Standard TT"', '700 7px "Old Standard TT"', '7px "Special Elite"'];
  const loaded = document.fonts ? Promise.all([...fonts.map(f => document.fonts.load(f)), document.fonts.ready]) : Promise.resolve();
  Promise.race([loaded, wait(1200)]).catch(() => {})
    .then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))) // let page.js draw the photo
    .then(() => Promise.race([snapshot(), wait(2500, null)]).catch(() => null))
    .then(snap => {
      placeStamp();
      tex = snap || paintTexture();
      back = paintBack();
      requestAnimationFrame(tick);
    });
})();
