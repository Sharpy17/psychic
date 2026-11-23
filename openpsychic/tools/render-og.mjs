// Renders the link preview image and the home-screen icon with a local Chrome, headless:
//   public/img/og-card.jpg          1200 x 630, from tools/og-card.html (JPEG keeps it small for chat apps)
//   public/img/apple-touch-icon.png  180 x 180, the favicon on the desk's dark brown
// usage: node tools/render-og.mjs   (set CHROME to Chrome's path if it isn't in the usual place)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const pub = join(here, '..', 'public');
const CHROME = process.env.CHROME || {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
}[process.platform] || 'google-chrome';

const port = 9400 + Math.floor(Math.random() * 400);
const profile = mkdtempSync(join(tmpdir(), 'pp-render-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, '--hide-scrollbars',
  '--allow-file-access-from-files', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 100 && !target; i++) {
  await wait(200);
  try { target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(); } catch {}
}
if (!target) throw new Error(`Chrome did not start (tried ${CHROME}). Set CHROME to its path.`);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id); });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });

async function shoot(url, width, height, out, format = 'png') {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await wait(800);
  await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)))', awaitPromise: true });
  const shot = await send('Page.captureScreenshot', { format, quality: format === 'jpeg' ? 86 : undefined, clip: { x: 0, y: 0, width, height, scale: 1 } });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
  console.log('wrote', out);
}

try {
  await send('Page.enable');
  await shoot(pathToFileURL(join(here, 'og-card.html')).href, 1200, 630, join(pub, 'img', 'og-card.jpg'), 'jpeg');
  const icon = `<!doctype html><body style="margin:0;width:180px;height:180px;display:grid;place-items:center;background:#2a1c13">
    <img src="${pathToFileURL(join(pub, 'favicon.svg')).href}" width="150" height="150"></body>`;
  const iconFile = join(profile, 'icon.html');
  writeFileSync(iconFile, icon);
  await shoot(pathToFileURL(iconFile).href, 180, 180, join(pub, 'img', 'apple-touch-icon.png'));
} finally {
  ws.close();
  chrome.kill();
  await wait(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold it briefly */ }
}
