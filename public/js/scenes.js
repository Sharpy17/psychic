// "Staff photos" for the picture desk: greyscale scenes that page.js turns into halftone.
// One is picked per visit (never the same twice in a row) along with its headline and caption.
(() => {
  const PP = (window.PP = window.PP || {});
  PP.scenes = PP.scenes || {};
  const TAU = Math.PI * 2;

  // ---------- drawing helpers (everything is dark ink on a lighter backdrop) ----------
  function sky(g, w, h, top, bottom) {
    const s = g.createLinearGradient(0, 0, 0, h);
    s.addColorStop(0, top);
    s.addColorStop(1, bottom);
    g.fillStyle = s;
    g.fillRect(0, 0, w, h);
  }
  function glow(g, x, y, r, a = 1) {
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, `rgba(255,255,255,${a})`);
    s.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = s;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // A hat on a head whose top is at (cx, top) and whose half-width is r.
  // kind: 'fedora' (dented crown, wide brim), 'bowler' (round dome) or 'cap' (bill facing `dir`).
  function hat(g, kind, cx, top, r, dir = 1) {
    g.beginPath();
    if (kind === 'fedora') {
      const b = top + r * 0.3;
      g.ellipse(cx, b, r * 1.6, r * 0.2, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(cx - r * 0.88, b);
      g.lineTo(cx - r * 0.8, top - r * 0.5);
      g.quadraticCurveTo(cx, top - r * 0.28, cx + r * 0.8, top - r * 0.5);
      g.lineTo(cx + r * 0.88, b);
    } else if (kind === 'bowler') {
      const b = top + r * 0.35;
      g.ellipse(cx, b, r * 1.3, r * 0.17, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(cx + r * 0.95, b);
      g.ellipse(cx, b, r * 0.95, r * 0.95, 0, 0, Math.PI, true);
    } else if (kind === 'cap') {
      const b = top + r * 0.5;
      g.ellipse(cx + dir * r * 1.05, b, r * 0.65, r * 0.15, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(cx + r * 1.02, b);
      g.ellipse(cx, b, r * 1.02, r * 0.75, 0, 0, Math.PI, true);
    }
    g.fill();
  }

  // A person from the chest up, seen from behind or in profile: head, neck and sloping
  // shoulders. `lean` tips the head forward (-1 left, 1 right) and gives it a nose that way.
  // Options: hat ('fedora' | 'bowler' | 'cap') and coat (a turned-up collar).
  function bust(g, x, base, s, lean = 0, ink = '#141414', { hat: hatKind, coat } = {}) {
    g.fillStyle = ink;
    const hx = x + lean * s * 0.12, hy = base - s * 1.1;
    g.beginPath(); // head
    g.ellipse(hx, hy, s * 0.3, s * 0.36, lean * 0.18, 0, TAU);
    g.fill();
    if (lean) { // nose and chin, so the head reads as facing somewhere
      g.beginPath();
      g.moveTo(hx + lean * s * 0.27, hy - s * 0.02);
      g.lineTo(hx + lean * s * 0.34, hy + s * 0.07);
      g.lineTo(hx + lean * s * 0.27, hy + s * 0.11);
      g.fill();
    }
    g.beginPath(); // neck
    g.moveTo(x + lean * s * 0.08 - s * 0.14, hy + s * 0.2);
    g.lineTo(x + lean * s * 0.08 + s * 0.14, hy + s * 0.2);
    g.lineTo(x + s * 0.17, base - s * 0.58);
    g.lineTo(x - s * 0.17, base - s * 0.58);
    g.fill();
    g.beginPath(); // shoulders slope down into the arms, then the chest
    g.moveTo(x - s * 0.8, base + 2);
    g.bezierCurveTo(x - s * 0.82, base - s * 0.3, x - s * 0.66, base - s * 0.52, x - s * 0.36, base - s * 0.6);
    g.quadraticCurveTo(x - s * 0.18, base - s * 0.66, x, base - s * 0.66);
    g.quadraticCurveTo(x + s * 0.18, base - s * 0.66, x + s * 0.36, base - s * 0.6);
    g.bezierCurveTo(x + s * 0.66, base - s * 0.52, x + s * 0.82, base - s * 0.3, x + s * 0.8, base + 2);
    g.fill();
    if (coat) { // a turned-up collar on each side of the neck
      [-1, 1].forEach(side => {
        g.beginPath();
        g.moveTo(x + side * s * 0.1, base - s * 0.62);
        g.lineTo(x + side * s * 0.22, base - s * 0.8);
        g.lineTo(x + side * s * 0.34, base - s * 0.6);
        g.fill();
      });
    }
    if (hatKind) hat(g, hatKind, hx, hy - s * 0.36, s * 0.3, lean || 1);
  }

  // A filled limb segment: a tapered capsule from a (half-width ra) to b (half-width rb).
  function taper(g, a, b, ra, rb) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    g.beginPath();
    g.moveTo(a[0] + nx * ra, a[1] + ny * ra);
    g.lineTo(b[0] + nx * rb, b[1] + ny * rb);
    g.lineTo(b[0] - nx * rb, b[1] - ny * rb);
    g.lineTo(a[0] - nx * ra, a[1] - ny * ra);
    g.fill();
    g.beginPath(); g.arc(a[0], a[1], ra, 0, TAU); g.fill();
    g.beginPath(); g.arc(b[0], b[1], rb, 0, TAU); g.fill();
  }
  // A limb through several joints, with a half-width at each one (thigh, knee, calf, ankle...).
  function chain(g, pts, radii) {
    for (let i = 1; i < pts.length; i++) taper(g, pts[i - 1], pts[i], radii[i - 1], radii[i]);
  }

  // A standing person facing right, feet at `ground`, about 1.85 * s tall with adult
  // proportions (the head is an eighth of the height). The silhouette is built from shapes,
  // not lines: sloping shoulders, a waist, thighs and calves, shoes, a jaw and a nose.
  // pose: null for arms down, or
  //   { point: [x, y] }   points a finger at that spot in the picture, leaning towards it
  //   { temple: true }    fingers to the temple, the psychic's pose
  //   { cheer: true }     a fist in the air
  // plus look: [x, y] to turn the head towards something. Options: hat, coat, child (a bigger head).
  // Returns where the eye is, for drawing a line of sight.
  function figure(g, x, ground, s, pose = null, ink = '#141414', { hat: hatKind, coat, child } = {}) {
    pose = pose || {};
    g.fillStyle = ink;
    g.strokeStyle = ink;
    const P = (dx, dy) => [x + dx * s, ground - dy * s]; // y measured up from the ground
    const lean = pose.point ? 0.07 : pose.cheer ? -0.03 : 0; // the upper body tips towards what they point at
    const hip = P(0, 0.9), cl = Math.cos(lean), sl = Math.sin(lean);
    const U = (dx, dy) => { // upper-body points, turned about the hips by the lean
      const [px, py] = P(dx, dy), vx = px - hip[0], vy = py - hip[1];
      return [hip[0] + vx * cl - vy * sl, hip[1] + vx * sl + vy * cl];
    };
    const sleeve = coat ? 1.18 : 1;
    const arm = pts => chain(g, pts, [s * 0.056 * sleeve, s * 0.04 * sleeve, s * 0.029]);
    const hand = (p, r = 0.036) => { g.beginPath(); g.ellipse(p[0], p[1], s * r * 0.85, s * r * 1.2, 0, 0, TAU); g.fill(); };

    // Legs: the weight on the back leg, the front knee eased and its foot a little forward.
    [[-0.075, [-0.07, 0.48], [-0.078, 0.32], [-0.07, 0.07]],
     [0.075, [0.105, 0.49], [0.1, 0.33], [0.1, 0.07]]].forEach(([hx, knee, calf, ankle]) => {
      const a = P(...ankle);
      chain(g, [P(hx, 0.9), P(...knee), P(...calf), a], [s * 0.085, s * 0.05, s * 0.056, s * 0.032]);
      g.beginPath(); // a shoe: heel, instep, rounded toe
      g.moveTo(a[0] - s * 0.045, a[1] - s * 0.005);
      g.quadraticCurveTo(a[0] + s * 0.03, a[1] - s * 0.03, a[0] + s * 0.1, ground - s * 0.032);
      g.quadraticCurveTo(a[0] + s * 0.135, ground - s * 0.01, a[0] + s * 0.1, ground);
      g.lineTo(a[0] - s * 0.05, ground);
      g.closePath();
      g.fill();
    });

    // The far arm hangs just behind the body, or has its hand in a coat pocket.
    if (coat && !pose.cheer) arm([U(-0.16, 1.46), U(-0.21, 1.2), U(-0.13, 1.0)]);
    else { arm([U(-0.16, 1.46), U(-0.21, 1.19), U(-0.19, 0.94)]); hand(U(-0.19, 0.9)); }

    // Torso: trapezius sloping into round shoulders, the ribs narrowing to a waist, then hips.
    g.beginPath();
    g.moveTo(...U(-0.045, 1.61));
    g.quadraticCurveTo(...U(-0.1, 1.56), ...U(-0.19, 1.51));
    g.quadraticCurveTo(...U(-0.24, 1.47), ...U(-0.215, 1.36));
    g.quadraticCurveTo(...U(-0.19, 1.2), ...U(-0.14, 1.07));
    g.quadraticCurveTo(...U(-0.175, 0.98), ...U(-0.16, 0.86));
    g.lineTo(...P(0.16, 0.86));
    g.quadraticCurveTo(...U(0.175, 0.98), ...U(0.14, 1.07));
    g.quadraticCurveTo(...U(0.205, 1.22), ...U(0.215, 1.36)); // the chest a little fuller in front
    g.quadraticCurveTo(...U(0.24, 1.47), ...U(0.19, 1.51));
    g.quadraticCurveTo(...U(0.1, 1.56), ...U(0.045, 1.61));
    g.closePath();
    g.fill();
    taper(g, U(0, 1.57), U(0.012, 1.67), s * 0.046, s * 0.04); // neck

    if (coat) {
      g.beginPath(); // the skirt of the coat, falling from the waist to below the knee, open at the front
      g.moveTo(...U(-0.15, 1.08));
      g.lineTo(...P(-0.235, 0.4));
      g.lineTo(...P(0.035, 0.37));
      g.lineTo(...P(0.06, 0.5));
      g.lineTo(...P(0.09, 0.37));
      g.lineTo(...P(0.265, 0.42));
      g.lineTo(...U(0.15, 1.08));
      g.fill();
      g.beginPath(); // the collar, turned up
      g.moveTo(...U(-0.12, 1.53)); g.lineTo(...U(-0.06, 1.67)); g.lineTo(...U(0.0, 1.55));
      g.moveTo(...U(0.12, 1.53)); g.lineTo(...U(0.075, 1.66)); g.lineTo(...U(0.01, 1.55));
      g.fill();
    }

    // The head, turned up or down towards whatever they're looking at.
    const head = U(0.015, 1.735);
    const look = pose.look || pose.point;
    let tilt = look ? Math.max(-0.45, Math.min(0.25, Math.atan2(look[1] - head[1], look[0] - head[0]) * 0.55)) : 0;
    if (pose.cheer && !look) tilt = -0.25;
    g.save();
    g.translate(...head);
    g.rotate(tilt);
    if (child) { g.translate(0, -s * 0.03); g.scale(1.3, 1.3); } // children's heads are bigger for their size
    g.beginPath(); g.ellipse(0, -s * 0.005, s * 0.085, s * 0.108, 0, 0, TAU); g.fill();          // skull
    g.beginPath(); g.ellipse(-s * 0.03, -s * 0.02, s * 0.08, s * 0.09, 0, 0, TAU); g.fill();     // back of the head
    g.beginPath(); // jaw and chin
    g.moveTo(s * 0.04, s * 0.0);
    g.quadraticCurveTo(s * 0.075, s * 0.07, s * 0.045, s * 0.11);
    g.lineTo(-s * 0.04, s * 0.085);
    g.closePath();
    g.fill();
    g.beginPath(); // nose
    g.moveTo(s * 0.078, -s * 0.03); g.lineTo(s * 0.11, s * 0.025); g.lineTo(s * 0.075, s * 0.035);
    g.fill();
    if (hatKind) hat(g, hatKind, -s * 0.01, -s * 0.112, s * 0.1);
    g.restore();
    const eye = [head[0] + (s * 0.05 * Math.cos(tilt) + s * 0.01 * Math.sin(tilt)), head[1] + (s * 0.05 * Math.sin(tilt) - s * 0.01 * Math.cos(tilt))];

    // The near arm, which does the acting.
    g.fillStyle = ink;
    const sh = U(0.165, 1.46);
    if (pose.point) {
      const [tx, ty] = pose.point, L = Math.hypot(tx - sh[0], ty - sh[1]) || 1, ux = (tx - sh[0]) / L, uy = (ty - sh[1]) / L;
      const b = 0.14, bx = ux * Math.cos(b) - uy * Math.sin(b), by = ux * Math.sin(b) + uy * Math.cos(b); // the elbow drops a touch
      const el = [sh[0] + bx * s * 0.31, sh[1] + by * s * 0.31], wr = [el[0] + ux * s * 0.27, el[1] + uy * s * 0.27];
      arm([sh, el, wr]);
      const palm = [wr[0] + ux * s * 0.03, wr[1] + uy * s * 0.03];
      g.beginPath(); g.ellipse(palm[0], palm[1], s * 0.042, s * 0.028, Math.atan2(uy, ux), 0, TAU); g.fill();
      taper(g, palm, [palm[0] + ux * s * 0.1, palm[1] + uy * s * 0.1], s * 0.016, s * 0.011); // the pointing finger
      taper(g, palm, [palm[0] + (ux * 0.4 + uy) * s * 0.05, palm[1] + (uy * 0.4 - ux) * s * 0.05], s * 0.014, s * 0.01); // thumb
    } else if (pose.temple) { // the elbow comes forward and up, the fingertips rest on the temple
      const el = U(0.3, 1.47), wr = U(0.115, 1.7);
      arm([sh, el, wr]);
      taper(g, wr, U(0.07, 1.8), s * 0.03, s * 0.016);
    } else if (pose.cheer) {
      const wr = U(0.27, 1.95);
      arm([sh, U(0.31, 1.69), wr]);
      g.beginPath(); g.arc(wr[0], wr[1] - s * 0.03, s * 0.042, 0, TAU); g.fill(); // the fist
    } else {
      arm([sh, U(0.21, 1.19), U(0.19, 0.94)]);
      hand(U(0.19, 0.9));
    }
    return eye;
  }
  function leaf(g, x, y, len, ang, wid) {
    g.save();
    g.translate(x, y);
    g.rotate(ang);
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(len * 0.3, -wid, len * 0.85, -wid * 0.8, len, 0);
    g.bezierCurveTo(len * 0.85, wid * 0.8, len * 0.3, wid, 0, 0);
    g.fill();
    g.globalCompositeOperation = 'destination-out'; // the monstera's slits
    g.lineWidth = Math.max(1, wid * 0.08);
    for (let i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo(len * (0.2 + i * 0.17), -wid * 0.95);
      g.lineTo(len * (0.24 + i * 0.17), -wid * 0.3);
      g.moveTo(len * (0.2 + i * 0.17), wid * 0.95);
      g.lineTo(len * (0.24 + i * 0.17), wid * 0.3);
      g.stroke();
    }
    g.restore();
  }

  // ---------- noir set dressing: night light, fog, rain, blinds, bricks and shadows ----------
  // A small seeded random, so each picture comes out the same every time it's drawn.
  function seeded(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Ink that is a little lighter on the side facing a light at (x, y): a rim of light on a silhouette.
  function lit(g, x, y, r, near, far) {
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, near);
    s.addColorStop(1, far);
    return s;
  }
  // Darkens the corners, like a cheap lens at night.
  function vignette(g, w, h, a = 0.7) {
    const s = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    s.addColorStop(0, 'rgba(0,0,0,0)');
    s.addColorStop(1, `rgba(0,0,0,${a})`);
    g.fillStyle = s;
    g.fillRect(0, 0, w, h);
  }
  // Lifts the midtones while keeping black and white, so a night scene still reads once the
  // halftone screen (which darkens midtones) has printed it.
  function develop(g, gamma = 0.7) {
    const { width, height } = g.canvas;
    const img = g.getImageData(0, 0, width, height), d = img.data, curve = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) curve[i] = 255 * Math.pow(i / 255, gamma);
    for (let i = 0; i < d.length; i += 4) { d[i] = curve[d[i]]; d[i + 1] = curve[d[i + 1]]; d[i + 2] = curve[d[i + 2]]; }
    g.putImageData(img, 0, 0);
  }
  // A soft horizontal band of lit fog centred on y.
  function fog(g, w, y, band, a = 0.5) {
    const s = g.createLinearGradient(0, y - band, 0, y + band);
    s.addColorStop(0, 'rgba(235,235,235,0)');
    s.addColorStop(0.5, `rgba(235,235,235,${a})`);
    s.addColorStop(1, 'rgba(235,235,235,0)');
    g.fillStyle = s;
    g.fillRect(0, y - band, w, band * 2);
  }
  // A cone of light from (x, y) straight down: `top` and `bottom` are its half-widths.
  function beam(g, x, y, len, top, bottom, a = 0.3) {
    const s = g.createLinearGradient(0, y, 0, y + len);
    s.addColorStop(0, `rgba(255,255,255,${a})`);
    s.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = s;
    g.beginPath();
    g.moveTo(x - top, y); g.lineTo(x + top, y);
    g.lineTo(x + bottom, y + len); g.lineTo(x - bottom, y + len);
    g.fill();
  }
  // A pool of light on the ground, flattened into an ellipse.
  function pool(g, x, y, rx, ry, a = 0.5) {
    g.save();
    g.translate(x, y);
    g.scale(1, ry / rx);
    const s = g.createRadialGradient(0, 0, 0, 0, 0, rx);
    s.addColorStop(0, `rgba(255,255,255,${a})`);
    s.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = s;
    g.fillRect(-rx, -rx, rx * 2, rx * 2);
    g.restore();
  }
  // Slanting rain: short light streaks, thick enough to survive the halftone screen.
  function rain(g, w, h, R, n, a = 0.35) {
    g.strokeStyle = `rgba(235,235,235,${a})`;
    g.lineCap = 'round';
    for (let i = 0; i < n; i++) {
      const x = R() * w * 1.2, y = R() * h, l = h * (0.05 + R() * 0.06);
      g.lineWidth = 1.2 + R() * 1.3;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - l * 0.28, y + l); g.stroke();
    }
  }
  // Light through venetian blinds: slanted slats of light thrown across a wall.
  function blinds(g, x, y, w, h, n, slant, a = 0.3) {
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.fillStyle = `rgba(255,255,255,${a})`;
    const step = h / n;
    for (let i = -n; i < n * 2; i++) {
      const y0 = y + i * step;
      g.beginPath();
      g.moveTo(x, y0); g.lineTo(x + w, y0 + slant);
      g.lineTo(x + w, y0 + slant + step * 0.5); g.lineTo(x, y0 + step * 0.5);
      g.fill();
    }
    g.restore();
  }
  // Mortar lines of a brick wall in running bond.
  function bricks(g, x, y, w, h, bw, bh, mortar) {
    g.strokeStyle = mortar;
    g.lineWidth = Math.max(1.5, bh * 0.16);
    g.beginPath();
    for (let r = 0, yy = y; yy < y + h; r++, yy += bh) {
      g.moveTo(x, yy); g.lineTo(x + w, yy);
      for (let xx = x + (r % 2 ? bw / 2 : 0); xx < x + w; xx += bw) { g.moveTo(xx, yy); g.lineTo(xx, Math.min(y + h, yy + bh)); }
    }
    g.stroke();
  }
  // A cast-iron street lamp, `tall` from the ground; returns where its light sits.
  function streetLamp(g, x, ground, tall, ink = '#111') {
    const top = ground - tall, t = tall;
    g.fillStyle = ink;
    g.fillRect(x - t * 0.012, top, t * 0.024, tall);                        // pole
    g.fillRect(x - t * 0.03, ground - t * 0.07, t * 0.06, t * 0.07);         // foot
    g.fillRect(x - t * 0.022, top + t * 0.02, t * 0.044, t * 0.03);          // collar
    g.fillStyle = '#f4f4f4';                                                 // the lit glass
    g.beginPath();
    g.moveTo(x - t * 0.03, top); g.lineTo(x + t * 0.03, top);
    g.lineTo(x + t * 0.048, top - t * 0.1); g.lineTo(x - t * 0.048, top - t * 0.1);
    g.fill();
    g.fillStyle = ink;                                                       // cap and finial
    g.beginPath();
    g.moveTo(x - t * 0.065, top - t * 0.1); g.lineTo(x + t * 0.065, top - t * 0.1); g.lineTo(x, top - t * 0.16);
    g.fill();
    g.fillRect(x - t * 0.005, top - t * 0.19, t * 0.01, t * 0.04);
    return { x, y: top - t * 0.05 };
  }
  // Buildings standing on `base`: each [left, width, height] as fractions of the picture,
  // with a scatter of lit windows.
  function buildings(g, w, h, R, base, list, ink, lightA = 0.7) {
    list.forEach(([x0, bw, bh]) => {
      const left = w * x0, width = w * bw, top = base - h * bh;
      g.fillStyle = ink;
      g.fillRect(left, top, width, base - top + 1);
      const cw = w * 0.024, ch = h * 0.055;
      g.fillStyle = `rgba(225,225,225,${lightA})`;
      for (let yy = top + ch * 0.6; yy < base - ch; yy += ch) {
        for (let xx = left + cw * 0.4; xx < left + width - cw * 0.6; xx += cw) {
          if (R() < 0.28) g.fillRect(xx, yy, cw * 0.5, ch * 0.5);
        }
      }
    });
  }
  // A rooftop water tower: legs, a barrel tank and a cone roof.
  function waterTower(g, x, roof, s, ink) {
    g.fillStyle = ink;
    g.strokeStyle = ink;
    g.lineWidth = Math.max(1.5, s * 0.05);
    g.beginPath();
    [-0.35, -0.12, 0.12, 0.35].forEach(dx => { g.moveTo(x + dx * s, roof); g.lineTo(x + dx * s * 0.8, roof - s * 0.5); });
    g.moveTo(x - s * 0.33, roof - s * 0.22); g.lineTo(x + s * 0.33, roof - s * 0.28);
    g.stroke();
    g.fillRect(x - s * 0.36, roof - s * 1.15, s * 0.72, s * 0.66);
    g.beginPath();
    g.moveTo(x - s * 0.42, roof - s * 1.13); g.lineTo(x + s * 0.42, roof - s * 1.13); g.lineTo(x, roof - s * 1.45);
    g.fill();
  }
  // Paints something a second time as a soft shadow. The matrix [a, b, c, d, e, f] works about
  // the feet at (x, ground): [1, 0, -lean, -k, 0, 0] lays it along the floor, while an
  // enlarged, offset matrix stands it up on a wall behind.
  function shadow(g, w, h, x, ground, m, a, paint) {
    const off = document.createElement('canvas');
    off.width = Math.ceil(w);
    off.height = Math.ceil(h);
    const sg = off.getContext('2d');
    sg.translate(x, ground);
    sg.transform(...m);
    sg.translate(-x, -ground);
    paint(sg);
    g.save();
    g.globalAlpha = a;
    g.filter = 'blur(1.5px)';
    g.drawImage(off, 0, 0);
    g.restore();
  }
  // The goose, side on and facing left, standing with its feet near gy + 0.2h.
  function gooseShape(g, gx, gy, h, ink, eye = true) {
    g.fillStyle = ink;
    g.strokeStyle = ink;
    g.beginPath(); g.ellipse(gx, gy, h * 0.2, h * 0.11, -0.15, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(gx + h * 0.2, gy - h * 0.05); g.lineTo(gx + h * 0.34, gy - h * 0.14); g.lineTo(gx + h * 0.16, gy + h * 0.02); g.fill();
    g.lineWidth = h * 0.06;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(gx - h * 0.12, gy - h * 0.05);
    g.bezierCurveTo(gx - h * 0.2, gy - h * 0.25, gx - h * 0.08, gy - h * 0.34, gx - h * 0.16, gy - h * 0.44);
    g.stroke();
    g.beginPath(); g.arc(gx - h * 0.17, gy - h * 0.46, h * 0.05, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(gx - h * 0.2, gy - h * 0.48); g.lineTo(gx - h * 0.3, gy - h * 0.45); g.lineTo(gx - h * 0.2, gy - h * 0.43); g.fill();
    g.lineWidth = h * 0.02;
    g.beginPath();
    g.moveTo(gx - h * 0.02, gy + h * 0.1); g.lineTo(gx - h * 0.03, gy + h * 0.2);
    g.moveTo(gx + h * 0.06, gy + h * 0.09); g.lineTo(gx + h * 0.06, gy + h * 0.2);
    g.stroke();
    if (eye) {
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(gx - h * 0.18, gy - h * 0.47, h * 0.011, 0, TAU); g.fill();
    }
  }

  // ---------- the scenes ----------
  // A detective's office after dark: the city glows through the blinds behind Gerald.
  PP.scenes.plant = (g, w, h) => {
    sky(g, w, h, '#7a7a7a', '#4a4a4a');
    const wl = w * 0.33, wr = w * 0.67, wt = h * 0.03, wb = h * 0.62;
    g.fillStyle = '#e9e9e9'; // the window, lit by the street outside
    g.fillRect(wl, wt, wr - wl, wb - wt);
    g.fillStyle = '#5c5c5c'; // a far rooftop and water tower through the glass
    g.fillRect(wl, h * 0.42, w * 0.12, wb - h * 0.42);
    waterTower(g, wl + w * 0.06, h * 0.42, h * 0.16, '#6a6a6a');
    g.fillStyle = '#4a4a4a'; // the blind's slats
    for (let y = wt + h * 0.03; y < wb; y += h * 0.042) g.fillRect(wl, y, wr - wl, h * 0.016);
    g.fillStyle = '#1a1a1a'; // window frame and the cross bar
    g.fillRect(wl - w * 0.012, wt - h * 0.02, wr - wl + w * 0.024, h * 0.025);
    g.fillRect(wl - w * 0.012, wt, w * 0.012, wb - wt);
    g.fillRect(wr, wt, w * 0.012, wb - wt);
    g.fillRect(w * 0.495, wt, w * 0.01, wb - wt);
    blinds(g, 0, h * 0.02, wl - w * 0.02, h * 0.78, 9, h * 0.16, 0.2); // the slats' light on the walls
    blinds(g, wr + w * 0.02, h * 0.02, w - wr, h * 0.78, 9, -h * 0.16, 0.2);
    glow(g, w * 0.5, h * 0.32, w * 0.36, 0.55);

    g.fillStyle = '#1b1b1b'; // the desk, with a lit front edge
    g.fillRect(0, h * 0.8, w, h * 0.2);
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.fillRect(0, h * 0.8, w, h * 0.012);
    const lx = w * 0.3; // a banker's lamp on the desk, pooling light
    pool(g, lx + w * 0.03, h * 0.84, w * 0.16, h * 0.04, 0.5);
    g.fillStyle = '#121212';
    g.beginPath(); g.ellipse(lx, h * 0.8, w * 0.035, h * 0.012, 0, 0, TAU); g.fill();
    g.fillRect(lx - w * 0.004, h * 0.68, w * 0.008, h * 0.12);
    g.beginPath(); g.ellipse(lx + w * 0.02, h * 0.68, w * 0.055, h * 0.035, 0, Math.PI, TAU); g.fill();
    beam(g, lx + w * 0.02, h * 0.685, h * 0.12, w * 0.05, w * 0.1, 0.35);
    g.fillStyle = '#161616'; // an ashtray, its smoke curling up into the light
    g.beginPath(); g.ellipse(w * 0.64, h * 0.805, w * 0.03, h * 0.012, 0, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(235,235,235,0.28)';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(w * 0.645, h * 0.79);
    g.bezierCurveTo(w * 0.62, h * 0.7, w * 0.67, h * 0.62, w * 0.64, h * 0.52);
    g.bezierCurveTo(w * 0.62, h * 0.45, w * 0.66, h * 0.4, w * 0.65, h * 0.33);
    g.stroke();

    g.fillStyle = '#141414'; // pot
    g.beginPath();
    g.moveTo(w * 0.45, h * 0.62); g.lineTo(w * 0.55, h * 0.62); g.lineTo(w * 0.535, h * 0.82); g.lineTo(w * 0.465, h * 0.82);
    g.fill();
    g.fillStyle = '#1c1c1c';
    const L = h * 0.5;
    [[-2.5, 1], [-2.0, 0.9], [-1.55, 1.05], [-1.1, 0.95], [-0.65, 1], [-3.0, 0.75], [-0.2, 0.75]].forEach(([a, k]) =>
      leaf(g, w * 0.5, h * 0.62, L * k, a, L * k * 0.32));
    g.fillStyle = '#0e0e0e'; // the plant's crown
    g.beginPath();
    const cx = w * 0.5, cy = h * 0.14, cw = h * 0.07;
    g.moveTo(cx - cw, cy); g.lineTo(cx - cw, cy - cw * 0.8); g.lineTo(cx - cw * 0.5, cy - cw * 0.3); g.lineTo(cx, cy - cw);
    g.lineTo(cx + cw * 0.5, cy - cw * 0.3); g.lineTo(cx + cw, cy - cw * 0.8); g.lineTo(cx + cw, cy);
    g.fill();

    const ink = (near, far) => lit(g, w * 0.5, h * 0.35, w * 0.55, near, far); // window light on the onlookers
    bust(g, w * 0.13, h * 1.0, h * 0.36, 1, ink('#383838', '#0c0c0c'), { hat: 'fedora', coat: true });
    bust(g, w * 0.26, h * 1.04, h * 0.28, 1, ink('#444', '#1a1a1a'));
    bust(g, w * 0.86, h * 1.0, h * 0.38, -1, ink('#383838', '#0c0c0c'), { hat: 'fedora' });
    bust(g, w * 0.73, h * 1.06, h * 0.27, -1, ink('#444', '#1a1a1a'), { hat: 'cap' });
    vignette(g, w, h, 0.6);
    develop(g);
  };

  // A night street: searchlights cross on the dot while the crowd below stares.
  PP.scenes.dot = (g, w, h) => {
    const R = seeded(7);
    sky(g, w, h, '#202020', '#9c9c9c');
    const x = w * 0.62, y = h * 0.24, r = h * 0.07;
    [[w * 0.16, -0.04], [w * 1.02, 0.05]].forEach(([sx, wob]) => { // two searchlights meeting on the dot
      const sy = h * 0.8, ang = Math.atan2(y - sy, x - sx) + wob, len = Math.hypot(x - sx, y - sy) * 1.25;
      g.save();
      g.translate(sx, sy);
      g.rotate(ang - Math.PI / 2);
      const s = g.createLinearGradient(0, 0, 0, len);
      s.addColorStop(0, 'rgba(255,255,255,0.32)');
      s.addColorStop(1, 'rgba(255,255,255,0.04)');
      g.fillStyle = s;
      g.beginPath(); g.moveTo(-3, 0); g.lineTo(3, 0); g.lineTo(len * 0.09, len); g.lineTo(-len * 0.09, len); g.fill();
      g.restore();
    });
    glow(g, x, y, r * 6, 0.9);
    g.strokeStyle = '#c4c4c4';
    g.lineWidth = 1.4;
    for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(x, y, r * (1 + i * 0.8), 0, TAU); g.stroke(); }
    g.fillStyle = '#0d0d0d';
    g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();

    buildings(g, w, h, R, h * 0.9, [[0.02, 0.1, 0.42], [0.13, 0.08, 0.5], [0.42, 0.1, 0.36], [0.82, 0.12, 0.46]], '#6a6a6a', 0.6); // far row
    waterTower(g, w * 0.17, h * 0.4, h * 0.14, '#6a6a6a');
    buildings(g, w, h, R, h * 0.95, [[-0.02, 0.12, 0.36], [0.1, 0.1, 0.27], [0.74, 0.1, 0.32], [0.86, 0.16, 0.4]], '#3c3c3c', 0.8); // near row
    g.strokeStyle = '#3c3c3c'; // a fire escape zigzagging down the near building
    g.lineWidth = 2;
    g.beginPath();
    for (let i = 0, fy = h * 0.6; i < 4; i++, fy += h * 0.08) {
      g.moveTo(w * 0.875, fy); g.lineTo(w * 0.955, fy);
      g.moveTo(w * (i % 2 ? 0.88 : 0.95), fy); g.lineTo(w * (i % 2 ? 0.95 : 0.88), fy + h * 0.08);
    }
    g.stroke();
    fog(g, w, h * 0.82, h * 0.12, 0.75); // street haze behind the crowd
    const lamp = streetLamp(g, w * 0.7, h * 1.02, h * 0.62, '#1c1c1c');
    glow(g, lamp.x, lamp.y, h * 0.22, 0.85);

    for (let row = 0; row < 3; row++) {
      const n = 10 + row * 3, s = h * (0.13 + row * 0.05);
      for (let i = 0; i < n; i++) {
        const px = ((i + 0.5 + (R() - 0.5) * 0.6) / n) * w;
        const wear = R(); // it's that kind of town: most of them wear a hat
        bust(g, px, h * (0.92 + row * 0.08), s, (x - px) / w * 0.6, row ? '#141414' : '#2c2c2c',
          { hat: wear < 0.45 ? 'fedora' : wear < 0.6 ? 'bowler' : wear < 0.68 ? 'cap' : null, coat: R() < 0.4 });
      }
    }
    figure(g, w * 0.3, h * 1.02, h * 0.42, { point: [x, y] }, lit(g, x, y, w * 0.6, '#262626', '#0a0a0a'), { hat: 'fedora', coat: true }); // the one who spotted it
    vignette(g, w, h, 0.55);
    develop(g);
  };

  // A wet alley at night: the target is painted on the bricks under a lamp, and it's raining.
  PP.scenes.plane = (g, w, h) => {
    const R = seeded(11);
    const bx = w * 0.8, by = h * 0.46, br = h * 0.3, floor = h * 0.88;
    g.fillStyle = '#9a9a9a'; // the brick wall
    g.fillRect(0, 0, w, floor);
    bricks(g, 0, -h * 0.01, w, floor, w / 15, h / 19, '#6a6a6a');
    glow(g, bx, h * 0.3, h * 0.8, 0.6); // the wall lamp's light on the bricks
    const dark = g.createLinearGradient(0, 0, w * 0.75, 0); // the alley falls into shadow away from the lamp
    dark.addColorStop(0, 'rgba(0,0,0,0.35)');
    dark.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = dark;
    g.fillRect(0, 0, w, floor);
    for (let i = 5; i > 0; i--) { // the target, painted on
      g.fillStyle = i % 2 ? '#1c1c1c' : '#d4d4d4';
      g.beginPath(); g.arc(bx, by, (br * i) / 5, 0, TAU); g.fill();
    }
    g.fillStyle = '#141414'; // the lamp: a bracket and a dish shade
    g.fillRect(bx - w * 0.004, 0, w * 0.008, h * 0.04);
    g.beginPath(); g.ellipse(bx, h * 0.05, w * 0.045, h * 0.03, 0, Math.PI, TAU); g.fill();
    g.fillStyle = '#f2f2f2';
    g.beginPath(); g.ellipse(bx, h * 0.05, w * 0.03, h * 0.008, 0, 0, TAU); g.fill();
    beam(g, bx, h * 0.055, h * 0.83, w * 0.04, w * 0.2, 0.22);
    g.fillStyle = '#1f1f1f'; // a drainpipe down the corner, with brackets
    g.fillRect(w * 0.035, 0, w * 0.018, floor);
    for (let yy = h * 0.12; yy < floor; yy += h * 0.2) g.fillRect(w * 0.03, yy, w * 0.028, h * 0.012);

    g.fillStyle = '#1c1c1c'; // wet ground, mirroring the target and the lamp
    g.fillRect(0, floor, w, h - floor);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = `rgba(230,230,230,${0.06 + R() * 0.08})`;
      g.fillRect(bx - br + R() * br * 2 - w * 0.06, floor + h * (0.015 + i * 0.018), w * (0.04 + R() * 0.1), h * 0.008);
    }
    pool(g, bx, floor + h * 0.05, w * 0.2, h * 0.04, 0.35);

    g.strokeStyle = '#2a2a2a'; // the flight path
    g.lineWidth = 2;
    g.setLineDash([7, 7]);
    g.beginPath();
    g.moveTo(w * 0.46 + h * 0.33 * 0.3, h * 0.97 - h * 0.33 * 2.05); // from the pilot's hand
    g.bezierCurveTo(w * 0.53, h * 0.0, w * 0.63, h * 0.06, bx - h * 0.05, by - h * 0.02);
    g.stroke();
    g.setLineDash([]);
    g.save(); // the plane, nose in the bullseye
    g.translate(bx - h * 0.04, by - h * 0.02);
    g.rotate(0.42);
    g.fillStyle = '#f7f7f7';
    g.strokeStyle = '#111';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(-h * 0.34, -h * 0.13); g.lineTo(-h * 0.25, 0); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#9a9a9a';
    g.beginPath(); g.moveTo(0, 0); g.lineTo(-h * 0.25, 0); g.lineTo(-h * 0.31, h * 0.07); g.closePath(); g.fill(); g.stroke();
    g.restore();

    const adult = [w * 0.13, h * 0.95, h * 0.44, { point: [bx, by] }], kid = [w * 0.46, h * 0.97, h * 0.33, { cheer: true, look: [bx, by] }];
    shadow(g, w, h, adult[0], adult[1], [1, 0, 0.9, -0.12, 0, 0], 0.5, sg => { // the lamp throws their shadows back along the ground
      figure(sg, ...adult, '#000', { coat: true });
      figure(sg, ...kid, '#000', { hat: 'cap', child: true });
    });
    const ink = (near, far) => lit(g, bx, h * 0.1, w * 0.85, near, far);
    figure(g, ...adult, ink('#2a2a2a', '#0a0a0a'), { hat: 'fedora', coat: true });
    figure(g, ...kid, ink('#333', '#141414'), { hat: 'cap', child: true }); // the pilot, aged nine
    rain(g, w, h, R, 130, 0.4);
    vignette(g, w, h, 0.6);
    develop(g);
  };

  // A dark room, lit only by the phone and the streetlight slanting through the blinds.
  PP.scenes.huddle = (g, w, h) => {
    sky(g, w, h, '#6a6a6a', '#2a2a2a');
    blinds(g, 0, 0, w, h * 0.75, 7, -h * 0.3, 0.18);
    const px = w * 0.5, py = h * 0.66;
    glow(g, px, py, h * 0.75, 1);
    g.fillStyle = '#fff';
    g.save(); g.translate(px, py); g.rotate(-0.12);
    g.fillRect(-h * 0.06, -h * 0.1, h * 0.12, h * 0.2);
    g.restore();
    const ink = (near, far) => lit(g, px, py, h * 0.95, near, far); // faces lit from below by the screen
    bust(g, w * 0.5, h * 0.5, h * 0.22, 0, ink('#3a3a3a', '#1a1a1a'), { hat: 'fedora' });
    bust(g, w * 0.22, h * 1.08, h * 0.5, 1, ink('#2e2e2e', '#0a0a0a'), { hat: 'fedora' });
    bust(g, w * 0.36, h * 1.04, h * 0.36, 1, ink('#363636', '#121212'));
    bust(g, w * 0.78, h * 1.08, h * 0.5, -1, ink('#2e2e2e', '#0a0a0a'));
    bust(g, w * 0.64, h * 1.04, h * 0.36, -1, ink('#363636', '#121212'), { hat: 'cap' });
    g.fillStyle = ink('#3a3a3a', '#141414'); // forearms reaching in, hands holding the phone
    [[-1, 0.06], [1, 0.04]].forEach(([side, dy]) => {
      const elbow = [w * 0.5 + side * w * 0.21, h * 1.02], wrist = [px + side * h * 0.1, py + h * (dy + 0.04)];
      taper(g, elbow, wrist, h * 0.045, h * 0.026);
      g.beginPath(); g.ellipse(px + side * h * 0.065, py + h * dy, h * 0.03, h * 0.042, side * 0.5, 0, TAU); g.fill();
    });
    g.strokeStyle = 'rgba(230,230,230,0.22)'; // cigarette smoke drifting through the light
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(w * 0.42, h * 0.55);
    g.bezierCurveTo(w * 0.36, h * 0.4, w * 0.48, h * 0.32, w * 0.42, h * 0.18);
    g.bezierCurveTo(w * 0.38, h * 0.1, w * 0.44, h * 0.04, w * 0.4, -h * 0.02);
    g.stroke();
    vignette(g, w, h, 0.55);
    develop(g);
  };

  // A foggy park at night: one street lamp between the psychic and the goose.
  PP.scenes.goose = (g, w, h) => {
    sky(g, w, h, '#3a3a3a', '#b4b4b4'); // the dark sky sinks into lit fog
    g.fillStyle = '#6c6c6c'; // trees, half lost in the fog
    [[0.05, 0.12], [0.2, 0.09], [0.82, 0.13], [0.95, 0.1], [0.62, 0.07]].forEach(([tx, tr]) => {
      g.beginPath(); g.ellipse(w * tx, h * 0.6, w * tr, h * tr * 2.2, 0, 0, TAU); g.fill();
    });
    fog(g, w, h * 0.66, h * 0.14, 0.55);
    g.fillStyle = '#2c2c2c'; // the park railings
    g.fillRect(0, h * 0.66, w, h * 0.012);
    for (let rx = w * 0.01; rx < w; rx += w * 0.028) {
      g.fillRect(rx, h * 0.645, w * 0.005, h * 0.18);
      g.beginPath(); g.arc(rx + w * 0.0025, h * 0.645, w * 0.005, 0, TAU); g.fill();
    }
    g.fillStyle = '#262626'; // the wet path
    g.fillRect(0, h * 0.82, w, h * 0.18);
    const lamp = streetLamp(g, w * 0.5, h * 0.86, h * 0.74, '#141414');
    pool(g, lamp.x, h * 0.9, w * 0.3, h * 0.06, 0.55);
    const streak = g.createLinearGradient(0, h * 0.84, 0, h); // the lamp's reflection in the wet path
    streak.addColorStop(0, 'rgba(255,255,255,0.45)');
    streak.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = streak;
    g.fillRect(lamp.x - w * 0.012, h * 0.84, w * 0.024, h * 0.16);
    glow(g, lamp.x, lamp.y, h * 0.45, 0.8);
    beam(g, lamp.x, lamp.y + h * 0.04, h * 0.7, w * 0.02, w * 0.18, 0.18);

    const gx = w * 0.68, gy = h * 0.68;
    const psychic = [w * 0.3, h * 0.92, h * 0.44, { temple: true, look: [gx - h * 0.17, gy - h * 0.46] }];
    shadow(g, w, h, psychic[0], psychic[1], [1, 0, 1.1, -0.1, 0, 0], 0.55, sg => // long shadows away from the lamp
      figure(sg, ...psychic, '#000', { hat: 'fedora', coat: true }));
    shadow(g, w, h, gx, gy + h * 0.2, [1, 0, -1.1, -0.12, 0, 0], 0.55, sg => gooseShape(sg, gx, gy, h, '#000', false));
    const ink = (near, far) => lit(g, lamp.x, lamp.y, w * 0.6, near, far);
    gooseShape(g, gx, gy, h, ink('#2a2a2a', '#101010'));
    const eye = figure(g, ...psychic, ink('#2a2a2a', '#0a0a0a'), { hat: 'fedora', coat: true }); // fingers to the temple
    g.strokeStyle = '#d0d0d0'; // the stare
    g.lineWidth = 1.5;
    g.setLineDash([3, 6]);
    g.beginPath(); g.moveTo(eye[0] + h * 0.02, eye[1]); g.lineTo(gx - h * 0.22, gy - h * 0.47); g.stroke();
    g.setLineDash([]);
    vignette(g, w, h, 0.55);
    develop(g);
  };

  // ---------- one story per scene ----------
  const STORIES = [
    { scene: 'plant', kicker: 'Botany · Exclusive', head: 'Houseplant Picks Game Night Winner for Third Week Running',
      deck: 'Gerald, a monstera, has never once been more than a dot away', caption: 'Gerald, centre, moments before calling it. Friends were not consulted.' },
    { scene: 'dot', kicker: 'Sightings · Live', head: 'Crowd Stops Traffic to Stare at a Single Dot',
      deck: 'Everyone agreed where it was. Nobody agreed why', caption: 'Onlookers on Market Street, 8:02 p.m. One man claims he “saw it coming”.' },
    { scene: 'plane', kicker: 'Aviation · Bullseye', head: 'Paper Plane Lands Dead Centre; Pilot Says “I Just Knew”',
      deck: 'Investigators find the flight path matched the clue exactly', caption: 'The flight, reconstructed. The pilot is nine.' },
    { scene: 'huddle', kicker: 'Living · Developing', head: 'Five Friends Huddle Over One Phone, Refuse to Explain',
      deck: 'Witnesses report shouting, then silence, then “FUNNY BUT UGLY”', caption: 'The huddle, as seen through a window. The phone has since been passed on.' },
    { scene: 'goose', kicker: 'Wildlife · Standoff', head: 'Psychic and Goose Locked in Hour-Long Staring Contest',
      deck: 'The question, once again: just how scary is a goose?', caption: 'Left, a psychic. Right, the goose. The board has ruled it “somewhat scary”.' },
  ];
  let last = -1;
  try { last = +localStorage.getItem('pp-picture') ; } catch (e) {}
  let pick = Math.floor(Math.random() * (STORIES.length - 1));
  if (pick >= last && last >= 0) pick++;
  try { localStorage.setItem('pp-picture', pick); } catch (e) {}

  function show(i) {
    const s = STORIES[i];
    const $ = id => document.getElementById(id);
    $('photo').dataset.scene = s.scene;
    $('kicker').textContent = s.kicker;
    $('headline').textContent = s.head;
    $('deck').textContent = s.deck;
    $('caption').firstChild.textContent = s.caption + ' ';
    $('plate').textContent = `Plate ${i + 1} of ${STORIES.length}`;
    document.querySelectorAll('.frame').forEach((f, n) => f.classList.toggle('picked', n === i));
  }
  PP.pictureDesk = { stories: STORIES, current: pick, show };
  function pickFrame(i) {
    const p = PP.pictureDesk;
    if (i === p.current) return;
    p.current = i;
    try { localStorage.setItem('pp-picture', i); } catch (e) {}
    const fig = document.querySelector('.lead-photo');
    fig.classList.remove('develop');
    void fig.offsetWidth; // restart the developing animation
    show(i);
    PP.drawPhoto();
    fig.classList.add('develop');
  }

  // The contact sheet: every frame on the roll, the front-page one circled in grease pencil.
  function contactSheet() {
    const box = document.getElementById('frames');
    if (!box) return;
    box.innerHTML = STORIES.map((s, i) =>
      `<button type="button" class="frame" data-i="${i}" aria-label="Frame ${i + 1}: ${s.head}">` +
      `<canvas class="photo" data-scene="${s.scene}" data-cell="2.4" data-paper="#e9e3d4"></canvas><span>${26 - i}A</span></button>`).join('');
    box.addEventListener('click', e => {
      const f = e.target.closest('.frame');
      if (f) pickFrame(+f.dataset.i);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    contactSheet();
    if (!document.getElementById('photo')) return;
    show(pick);
    document.getElementById('next-photo').addEventListener('click', () => pickFrame((PP.pictureDesk.current + 1) % STORIES.length));
  });
})();
