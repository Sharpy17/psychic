// Renders the opening picture's images with a local Chrome, headless, from a running server:
//   public/img/ink/city.webp          the painted city (keyframe K1), everything outside the circus
//                                     taken down to grey, so only the circus has colour
//   public/img/ink/paper-wide.webp    the live front page's first screen, as the flying paper
//   public/img/ink/paper-narrow.webp  the same at phone width
// The paper is the real page (photographed with a transparent background, its torn edge and ink
// contour included), so when it lands where the page sits the hand-off is seamless.
// usage: node tools/render-opening.mjs [http://localhost:4100]   (the server must be running;
//        set CHROME to Chrome's path if it isn't in the usual place)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || 'http://localhost:4100';
const out = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'public', 'img', 'ink');
const CHROME = process.env.CHROME || {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
}[process.platform] || 'google-chrome';

const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), 'pp-opening-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, '--hide-scrollbars',
  `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 100 && !target; i++) {
  await wait(200);
  try { target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(); } catch {}
}
if (!target) throw new Error(`Chrome did not start (tried ${CHROME}). Set CHROME to its path.`);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const run = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
  return r.result.result.value;
};
const save = (name, dataUrl) => {
  writeFileSync(join(out, name), Buffer.from(dataUrl.split(',')[1], 'base64'));
  console.log('wrote', join('public/img/ink', name));
};

try {
  await send('Page.enable');
  // No opening, no motion: the page as it rests.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });

  // ---------- The city ----------
  await send('Page.navigate', { url: `${BASE}/robots.txt` });
  await wait(500);
  save('city.webp', await run(`(async () => {
    const img = new Image(); img.src = '${BASE}/intro-lab/keys/k1.png'; await img.decode();
    const W = img.width, H = img.height;
    const CIRCUS = { x: 1080 / 1672 * W, y: 500 / 941 * H, rx: 430 / 1672 * W, ry: 260 / 941 * H };
    const ROOF = 340 / 941 * H;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const im = x.getImageData(0, 0, W, H), d = im.data;
    const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), lerp = (a, b, u) => a + (b - a) * u;
    const KEEP = 0.1; // a trace of the paper's warmth outside the circus, no real colour
    for (let y = 0; y < H; y++) {
      const dy = (y - CIRCUS.y) / CIRCUS.ry;
      for (let xx = 0; xx < W; xx++) {
        const dx = (xx - CIRCUS.x) / CIRCUS.rx, k = clamp((Math.hypot(dx, dy) - 0.75) / 0.4), i = (y * W + xx) * 4;
        let keep = lerp(1, KEEP, k * k * (3 - 2 * k));
        // above the roofline only the strong red of the flag keeps colour, not the pink horizon
        if (y < ROOF) {
          const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
          const strong = clamp(((mx ? (mx - mn) / mx : 0) - 0.3) / 0.2);
          keep = lerp(keep, Math.min(keep, lerp(KEEP, 1, strong)), clamp((ROOF - y) / 30));
        }
        const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        d[i] = l + (d[i] - l) * keep; d[i + 1] = l + (d[i + 1] - l) * keep; d[i + 2] = l + (d[i + 2] - l) * keep;
      }
    }
    x.putImageData(im, 0, 0);
    return c.toDataURL('image/webp', 0.86);
  })()`));

  // ---------- The paper, at two widths ----------
  for (const [name, w, h, aspect] of [['paper-wide.webp', 1440, 900, 0.74], ['paper-narrow.webp', 390, 844, 2.05]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: w < 600 });
    await send('Page.navigate', { url: `${BASE}/` });
    await wait(3500);
    const rect = await run(`(async () => {
      await document.fonts.ready;
      const st = document.createElement('style');
      st.textContent = 'html, body { background: transparent !important; } .ink-bg, .ink-film, .opening { display: none !important; }';
      document.head.append(st);
      scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 400));
      const r = document.querySelector('.sheet').getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width };
    })()`);
    const height = Math.round(rect.width * aspect);
    const shot = await send('Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true,
      clip: { x: rect.x, y: rect.y, width: rect.width, height, scale: 1 },
    });
    // Tear the bottom edge to match the others, and ink it.
    save(name, await run(`(async () => {
      const img = new Image(); img.src = 'data:image/png;base64,${shot.result.data}'; await img.decode();
      const W = img.width, H = img.height, s = W / ${rect.width};
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const edge = (x) => H - 14 * s + (Math.sin(x / (61 * s)) * 2.2 + Math.sin(x / (23 * s) + 1.3) * 1.3 + Math.sin(x / (9 * s) + 4) * 0.6) * s;
      const path = () => { g.beginPath(); g.moveTo(0, edge(0)); for (let x = 0; x <= W; x += 4) g.lineTo(x, edge(x)); };
      g.globalCompositeOperation = 'destination-out';
      path(); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fill();
      g.globalCompositeOperation = 'source-atop';
      path(); g.strokeStyle = '#3b2b22'; g.lineWidth = 18 * s; g.lineJoin = 'round'; g.stroke();
      return c.toDataURL('image/webp', 0.8);
    })()`));
  }
} finally {
  ws.close();
  chrome.kill();
  await wait(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
