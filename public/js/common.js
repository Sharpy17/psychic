// Shared behaviour for every landing page variant: the demo board, sounds, toasts and the
// create/join room pop-ups. It's the script from landing.html, made configurable.
//
// Each variant page supplies the look (CSS + markup) and must contain:
//   #board-slot, #demo-top, #demo-bottom, #demo-left, #demo-right, #demo-clue,
//   #reveal-btn, #demo-result, #modal-root, #toast,
//   and buttons with data-action="create | join | reveal | shuffle | sound | contact | soon".
// It can tweak wording, sounds and hooks by setting window.LANDING before loading this file.

const CFG = Object.assign({
  wave: 'triangle',                 // oscillator type for clicks and chimes
  chime: [523, 659, 784],           // notes played on a scoring reveal
  results: { 4: 'Bullseye! You two share a brain.', 3: 'So close!', 2: 'In the zone.', 0: 'Way off. Awkward.' },
  revealLabel: 'Reveal target',
  againLabel: 'Play again',
  soundLabels: ['🔊', '🔇'],        // [on, off]
  onMove: null,                     // (pos) => {}           marker moved
  onCard: null,                     // (card) => {}          new card dealt
  onReveal: null,                   // (pts, dist, target) => {}
}, window.LANDING || {});

// ---------- Board ----------
// Positions are { x, y } from 0 to 100:
// x runs from the left label to the right label, y from the top label to the bottom label.

// The entry form never shows an answer; the reply draws the scoring rings itself.
const BOARD_RINGS = [];

// The printed board, shared by the entry form and the reply: a sunburst and grid in ink,
// with the playbill's marquee band around the frame. Positions stay 0-100 inside it.
function boardArt(clipId, band = true) {
  const n = v => +v.toFixed(2);
  let minor = '', major = '', ticks = '', rays = '';
  for (let i = 5; i < 100; i += 5) {
    const line = `M${i} 0V100M0 ${i}H100`;
    if (i % 10) minor += line;
    else if (i !== 50) { major += line; ticks += `M${i} 48.8V51.2M48.8 ${i}H51.2`; }
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, b = a + Math.PI / 16;
    rays += `M50 50L${n(50 + Math.cos(a) * 80)} ${n(50 + Math.sin(a) * 80)}L${n(50 + Math.cos(b) * 80)} ${n(50 + Math.sin(b) * 80)}Z`;
  }
  const star = (x, y, r) => {
    let d = '';
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5, k = i % 2 ? r * 0.42 : r;
      d += (i ? 'L' : 'M') + n(x + Math.cos(a) * k) + ' ' + n(y + Math.sin(a) * k);
    }
    return d + 'Z';
  };
  let frame = '<rect class="art-frame" width="100" height="100"/>';
  if (band) {
    let bulbs = '';
    const step = 106 / 14;
    for (let i = 1; i < 14; i++) {
      const p = n(-3 + i * step), lit = i % 2 ? 'art-bulb' : 'art-bulb lit';
      bulbs += `<circle class="${lit}" cx="${p}" cy="-3" r="0.95"/><circle class="${lit}" cx="${p}" cy="103" r="0.95"/><circle class="${lit}" cx="-3" cy="${p}" r="0.95"/><circle class="${lit}" cx="103" cy="${p}" r="0.95"/>`;
    }
    frame += `<rect class="art-frame" x="-6" y="-6" width="112" height="112"/>${bulbs}<path class="art-star" d="${star(-3, -3, 2.3)}${star(103, -3, 2.3)}${star(-3, 103, 2.3)}${star(103, 103, 2.3)}"/>`;
  }
  return {
    viewBox: band ? '-6.5 -6.5 113 113' : '-1 -1 102 102',
    back: `<g clip-path="url(#${clipId})"><path class="art-rays" d="${rays}"/><path class="art-minor" d="${minor}"/><path class="art-major" d="${major}"/></g><path class="art-axes" d="M50 0V100M0 50H100"/><path class="art-ticks" d="${ticks}"/><path class="art-star" d="${star(50, 50, 2.6)}"/>${frame}`,
  };
}

// Your guess, everywhere a guess is drawn (the board, the reply charts, the roster, the Daily
// Poll): an ink dot in a paper ring with a soft glow. Not an X, because an X reads as "the spot"
// and the spot is the target. Centred on (0, 0); styled in board.css.
const YOU_MARK = '<g class="you-mark"><circle class="you-glow" r="5.4"/><circle class="you-ring" r="3.2"/><circle class="you-core" r="1.75"/><circle class="you-shine" cx="-0.55" cy="-0.6" r="0.5"/></g>';

let boardCount = 0;
// `art` draws the printed background (see boardArt); the Daily Poll passes its own chart.
function createBoard(container, { onInput = () => {}, art: makeArt = boardArt } = {}) {
  const clamp = v => Math.max(0, Math.min(100, v));

  const rings = BOARD_RINGS.map(([r, pts]) => `<circle class="ring r${pts}" r="${r}"/>`).join('');
  const ringLabels = BOARD_RINGS.map(([r, pts], i) => {
    const inner = BOARD_RINGS[i + 1]?.[0] ?? 0;
    return `<text y="${-(r + inner) / 2 + 1.3}">${pts}</text>`;
  }).join('');

  const clipId = `board-clip-${++boardCount}`;
  const art = makeArt(clipId);
  container.innerHTML = `
    <svg class="board" viewBox="${art.viewBox}" role="application" aria-label="Board: drag the dot">
      <defs><clipPath id="${clipId}"><rect width="100" height="100"/></clipPath></defs>
      ${art.back}
      <g clip-path="url(#${clipId})">
        <rect class="board-face" width="100" height="100"/>
        <rect class="q q-tl" width="50" height="50"/>
        <rect class="q q-tr" x="50" width="50" height="50"/>
        <rect class="q q-bl" y="50" width="50" height="50"/>
        <rect class="q q-br" x="50" y="50" width="50" height="50"/>
        <g class="target"><g class="rings">${rings}${ringLabels}</g></g>
      </g>
      <line class="miss-line"/>
      <g class="marker">
        <circle class="marker-halo" r="5.5"/>
        ${YOU_MARK}
      </g>
    </svg>`;

  const svg = container.querySelector('svg');
  const marker = svg.querySelector('.marker');
  const target = svg.querySelector('.target');
  const ringsEl = svg.querySelector('.rings');
  const missLine = svg.querySelector('.miss-line');

  let current = { x: 50, y: 50 };
  let interactive = false;
  let dragging = false;

  function setMarker(pos) {
    current = { x: clamp(pos.x), y: clamp(pos.y) };
    marker.style.transform = `translate(${current.x}px, ${current.y}px)`;
    svg.setAttribute('aria-valuetext', `${Math.round(current.x)} across, ${Math.round(current.y)} down`);
  }

  function posFromEvent(e) {
    const p = svg.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const s = p.matrixTransform(svg.getScreenCTM().inverse());
    return { x: s.x, y: s.y };
  }

  function input(pos) {
    setMarker(pos);
    onInput({ ...current });
  }

  svg.addEventListener('pointerdown', e => {
    if (!interactive) return;
    dragging = true;
    svg.classList.add('dragging');
    svg.setPointerCapture(e.pointerId);
    input(posFromEvent(e)); // tapping anywhere jumps the dot there
  });
  svg.addEventListener('pointermove', e => {
    if (dragging) input(posFromEvent(e));
  });
  const endDrag = () => {
    dragging = false;
    svg.classList.remove('dragging');
  };
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  svg.addEventListener('keydown', e => {
    if (!interactive) return;
    const step = e.shiftKey ? 10 : 2;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (!moves[e.key]) return;
    e.preventDefault();
    input({ x: current.x + moves[e.key][0], y: current.y + moves[e.key][1] });
  });

  return {
    position: () => ({ ...current }),
    update({ marker: pos, target: t, interactive: canMove, revealed = false }) {
      interactive = canMove;
      svg.classList.toggle('interactive', canMove);
      svg.setAttribute('tabindex', canMove ? '0' : '-1');
      if (!dragging) setMarker(pos);
      if (t) target.style.transform = `translate(${t.x}px, ${t.y}px)`;
      ringsEl.classList.toggle('show', !!t);
      const showMiss = revealed && !!t;
      if (showMiss) {
        missLine.setAttribute('x1', current.x);
        missLine.setAttribute('y1', current.y);
        missLine.setAttribute('x2', t.x);
        missLine.setAttribute('y2', t.y);
      }
      missLine.classList.toggle('show', showMiss);
    },
  };
}

// ---------- Helpers ----------
const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rand = (min, max) => Math.random() * (max - min) + min;

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove('show'), 2400);
}

// ---------- Page fade: screens never just snap from one to the next ----------
// The old page fades off the paper, the new one inks in (soft blur to sharp, a few px rise).
const PPFade = window.PPFade = (() => {
  const quiet = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden;
  const fadeOut = (el, ms) => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in', fill: 'forwards' });
  async function swap(el, fn) {
    if (!el || quiet()) { fn(); return; }
    const out = fadeOut(el, 140);
    await out.finished.catch(() => {});
    try { fn(); } finally {
      // Start the fade-in before dropping the fade-out, so the new page never flashes in at full ink.
      const fadeIn = el.animate(
        [{ opacity: 0, translate: '0 8px', filter: 'blur(1.5px)' }, { opacity: 1, translate: '0 0', filter: 'blur(0)' }],
        { duration: 280, easing: 'cubic-bezier(.16, 1, .3, 1)' });
      out.cancel();
      await fadeIn.finished.catch(() => {});
    }
  }
  async function leave(url) {
    try { sessionStorage.setItem('pp-fade', '1'); } catch (e) { /* storage blocked */ }
    const sheet = document.querySelector('.sheet');
    if (sheet && !quiet()) await fadeOut(sheet, 160).finished.catch(() => {});
    location.href = url;
  }
  return { swap, leave };
})();

// ---------- Sound (tiny Web Audio blips, no files needed) ----------
let soundOn = true;
let audio = null;
function blip(freq = 520, dur = 0.07, type = CFG.wave, vol = 0.08) {
  if (!soundOn) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + dur);
  } catch (e) { /* audio unavailable; stay silent */ }
}

// Ripple + click sound on every .btn
document.addEventListener('pointerdown', e => {
  const btn = e.target.closest('.btn');
  if (!btn) return;
  const r = btn.getBoundingClientRect();
  const size = Math.max(r.width, r.height);
  const dot = document.createElement('span');
  dot.className = 'ripple';
  dot.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
  btn.appendChild(dot);
  setTimeout(() => dot.remove(), 600);
  blip(btn.classList.contains('primary') ? 660 : 480);
});

// ---------- Modals ----------
const modalRoot = $('#modal-root');
let lastFocus = null;

function openModal(html, onMount) {
  lastFocus = document.activeElement;
  modalRoot.innerHTML = `<div class="modal-backdrop" data-close><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  onMount?.(modalRoot.querySelector('.modal'));
  modalRoot.querySelector('input, .btn')?.focus();
}
// The pop-up drops away before it is cleared, unless a new one has taken its place.
function closeModal() {
  const backdrop = modalRoot.querySelector('.modal-backdrop');
  if (!backdrop || backdrop.classList.contains('is-leaving')) return;
  lastFocus?.focus();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { modalRoot.innerHTML = ''; return; }
  backdrop.classList.add('is-leaving');
  setTimeout(() => backdrop.remove(), 220);
}
modalRoot.addEventListener('click', e => {
  if (e.target.matches('[data-close]')) closeModal();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && modalRoot.querySelector('.modal-backdrop')) closeModal();
});

// ---------- Mark keys ----------
// A key printed under a board, saying what each dot and line on it means.
// MARK_ICONS holds the little drawings; markKey([[icon, text], ...]) prints the list.
const MARK_ICONS = {
  you: YOU_MARK,
  crowd: '<circle class="crowd-glow" r="5"/><circle class="crowd-pip" r="2.4"/>',
  then: '<circle class="then-ring" r="3.2"/>',
  cloud: '<circle class="cloud-pip" cx="-3" cy="1.5" r="1.4"/><circle class="cloud-pip" cx="2.5" cy="2.5" r="1.4"/><circle class="cloud-pip" cx="0" cy="-2.5" r="1.4"/>',
  start: '<circle class="recap-start" r="2.2"/>',
  road: '<path class="recap-road" d="M-5 3 0-1 5 2"/>',
  target: '<circle class="reply-ring" r="4.6"/><circle class="reply-target" r="1.9"/>',
  miss: '<path class="reply-miss" d="M-5 0H5"/>',
  rival: '<circle class="reply-rival" r="4"/><text class="reply-letter" y="1.6">A</text>',
  trail: '<path class="trail" d="M-5 3-2-2 1 1 5-3"/>',
  heat: '<rect class="key-heat" x="-4.5" y="-4.5" width="9" height="9"/>',
};
const markKey = (items, label = 'What the marks on the board mean') =>
  `<ul class="mark-key" aria-label="${esc(label)}">${items.filter(Boolean).map(([icon, text]) =>
    `<li><svg viewBox="-6 -6 12 12" aria-hidden="true">${MARK_ICONS[icon]}</svg><span>${text}</span></li>`).join('')}</ul>`;

// ---------- Contact ----------
// The publisher's details for the Contact pop-up. Leave a field empty to hide its row.
const PUBLISHER = {
  name: 'DaiDai17',
  email: '',
  website: '',
  address: '',
};

function contactModal() {
  const p = PUBLISHER;
  const rows = [
    p.email && `<dt>Write to</dt><dd><a href="mailto:${esc(p.email)}">${esc(p.email)}</a></dd>`,
    p.website && `<dt>On the web</dt><dd><a href="${esc(p.website)}" target="_blank" rel="noopener">${esc(p.website.replace(/^https?:\/\//, ''))}</a></dd>`,
    p.address && `<dt>By post</dt><dd>${esc(p.address)}</dd>`,
  ].filter(Boolean).join('');
  openModal(`
    <h2>Letters to the Editor</h2>
    <p>The Psychic Plane is published by <b class="publisher">${esc(p.name)}</b>. Questions, ideas and bug reports are all welcome.</p>
    ${rows ? `<dl class="contact-list">${rows}</dl>` : '<p class="contact-soon">Our full contact details go to print soon.</p>'}
    <div class="modal-actions"><button type="button" class="btn primary" data-close>Close</button></div>`);
}

function aboutModal() {
  openModal(`
    <h2>Who we are</h2>
    <p><b class="publisher">${esc(PUBLISHER.name)}</b> makes The Psychic Plane: a party game dressed as a 1984 newspaper, where friends read each other's minds one clue at a time.</p>
    <p>Every round is played for one make-believe ticket to the circus.</p>
    <div class="modal-actions">
      <button type="button" class="btn" data-action="contact">Get in touch</button>
      <button type="button" class="btn primary" data-close>Close</button>
    </div>`);
}

function privacyModal() {
  openModal(`
    <h2>Privacy</h2>
    <p>No accounts and no sign-up. Here is everything the game keeps:</p>
    <ul class="privacy-list">
      <li><b>In your browser:</b> the name you last played under, your Daily Poll guesses and streak, and which picture you chose. Clear your browser's site data to remove them.</li>
      <li><b>In a room:</b> player names, clues and marks, held only while the room is open.</li>
      <li><b>For the Daily Poll:</b> where each guess landed, under a random ID, so we can show the crowd's dot. No name is attached.</li>
    </ul>
    <p>No analytics and no tracking cookies. Everything on the page, fonts included, comes from our own server, so no other company sees your visit.</p>
    <div class="modal-actions"><button type="button" class="btn primary" data-close>Close</button></div>`);
}

const GAME_MODES = {
  duel: { name: 'Head to Head', who: '2 players' },
  free: { name: 'Free for All', who: '3 to 8 players' },
  teams: { name: 'Team Against Team', who: '4 or more, at least 2 on each team' },
};

// Runs a room request from a pop-up, keeping it open with the reason if the request fails.
async function submitRoomForm(modal, request) {
  const button = modal.querySelector('[type="submit"]');
  const error = modal.querySelector('.modal-error');
  button.disabled = true;
  error.textContent = '';
  const res = await request();
  button.disabled = false;
  if (res.ok) {
    closeModal();
    [523, 784].forEach((f, i) => setTimeout(() => blip(f, 0.12), i * 100));
    return;
  }
  error.textContent = res.error;
  shake(modal, res.error);
}

function createModal(preset = 'free') {
  openModal(`
    <h2>Create a room</h2>
    <p>Pick a name your friends will recognise.</p>
    <form id="create-form" class="field" style="gap:16px">
      <label class="field"><span>Your name</span>
        <input id="create-name" maxlength="16" placeholder="e.g. Sam" autocomplete="nickname" value="${esc(PPGame.rememberedName())}"></label>
      <fieldset class="mode-pick">
        <legend>Pick your ring</legend>
        ${Object.entries(GAME_MODES).map(([id, m]) => `<label><input type="radio" name="game-mode" value="${id}"${id === preset ? ' checked' : ''}><span><b>${m.name}</b><small>${m.who}</small></span></label>`).join('')}
      </fieldset>
      <p class="modal-error" role="alert"></p>
      <div class="modal-actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Create room</button>
      </div>
    </form>`, modal => {
    modal.querySelector('#create-form').addEventListener('submit', e => {
      e.preventDefault();
      const name = modal.querySelector('#create-name').value.trim();
      if (!name) return shake(modal, 'Enter your name first');
      const mode = modal.querySelector('input[name="game-mode"]:checked').value;
      submitRoomForm(modal, () => PPGame.create(name, mode));
    });
  });
}

function joinModal(code = '') {
  openModal(`
    <h2>Join a room</h2>
    <p>Enter the 4-character code from your host.</p>
    <form id="join-form" class="field" style="gap:16px">
      <label class="field"><span>Your name</span>
        <input id="join-name" maxlength="16" placeholder="e.g. Sam" autocomplete="nickname" value="${esc(PPGame.rememberedName())}"></label>
      <label class="field"><span>Room code</span>
        <input id="join-code" class="field-code" maxlength="4" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(code)}"></label>
      <p class="modal-error" role="alert"></p>
      <div class="modal-actions">
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Join</button>
      </div>
    </form>`, modal => {
    const nameBox = modal.querySelector('#join-name');
    const codeBox = modal.querySelector('#join-code');
    codeBox.addEventListener('input', () => { codeBox.value = codeBox.value.replace(/[^a-z0-9]/gi, '').toUpperCase(); });
    modal.querySelector('#join-form').addEventListener('submit', e => {
      e.preventDefault();
      const name = nameBox.value.trim();
      if (!name) return shake(modal, 'Enter your name first');
      if (codeBox.value.length !== 4) return shake(modal, 'Room codes are 4 characters');
      submitRoomForm(modal, () => PPGame.join(codeBox.value, name));
    });
  });
  // openModal focuses the first box; move on if that one is already filled in.
  const first = modalRoot.querySelector('#join-name');
  if (first.value) modalRoot.querySelector(code ? '[type="submit"]' : '#join-code').focus();
}

function shake(el, msg) {
  el.classList.remove('shake');
  void el.offsetWidth; // restart the animation
  el.classList.add('shake');
  blip(180, 0.18, 'sawtooth', 0.05);
  toast(msg);
}

// ---------- Button actions ----------
document.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  if (action === 'create') createModal(el.dataset.mode);
  else if (action === 'join') joinModal();
  else if (action === 'sound') {
    soundOn = !soundOn;
    el.textContent = CFG.soundLabels[soundOn ? 0 : 1];
    el.setAttribute('aria-pressed', soundOn);
    toast(soundOn ? 'Sound on' : 'Sound off');
  } else if (action === 'contact' || action === 'about' || action === 'privacy') {
    e.preventDefault();
    ({ contact: contactModal, about: aboutModal, privacy: privacyModal })[action]();
  } else if (action === 'soon') {
    e.preventDefault();
    toast('Coming soon');
  }
});
