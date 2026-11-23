// Start-dot picker for the Daily Poll: a local page for placing each item's seed dots (the crowd a
// poll starts from) on its board. Saving writes them into server/daily-items.json. Restart the game
// server to use them.
//
//   node tools/start-picker/server.mjs      ->  http://localhost:4200
//
// Listens on this computer only (127.0.0.1). Not part of the live site.

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CARD_BY_ID } from '../../server/cards.js';
import { dayNumber } from '../../server/daily.js';
import { formatItems } from './format.mjs';

const PORT = Number(process.env.PICKER_PORT) || 4200;
const ITEMS = fileURLToPath(new URL('../../server/daily-items.json', import.meta.url));
const PAGE = new URL('./index.html', import.meta.url);
const FONTS = new URL('../../public/vendor/fonts/', import.meta.url);

const load = () => JSON.parse(readFileSync(ITEMS, 'utf8'));
const send = (res, status, type, body) => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
};
const json = (res, status, data) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(data));

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1_000_000) req.destroy(); else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// seeds: { "<item text>": [{ x, y }, ...] (1 to 10 dots) | null }. null removes the item's seeds
// (it then starts from a single dot in the centre).
function save(seeds) {
  const data = load();
  const onChart = (v) => Number.isFinite(v) && Math.abs(v) <= 100;
  let changed = 0;
  for (const item of data.items) {
    if (!Object.hasOwn(seeds, item.text)) continue;
    const list = seeds[item.text];
    delete item.start;
    if (list === null || (Array.isArray(list) && !list.length)) { delete item.seeds; changed++; continue; }
    if (!Array.isArray(list) || list.length > 10) throw new Error(`${item.text}: give 1 to 10 dots.`);
    item.seeds = list.map((p) => {
      const x = Math.round(Number(p?.x)), y = Math.round(Number(p?.y));
      if (!onChart(x) || !onChart(y)) throw new Error(`${item.text}: a dot is off the chart.`);
      return { x, y };
    });
    changed++;
  }
  writeFileSync(`${ITEMS}.tmp`, formatItems(data));
  renameSync(`${ITEMS}.tmp`, ITEMS);
  return changed;
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && pathname === '/') return send(res, 200, 'text/html; charset=utf-8', readFileSync(PAGE));
    if (req.method === 'GET' && /^\/fonts\/[a-z0-9-]+\.(woff2|css)$/.test(pathname)) {
      const type = pathname.endsWith('.css') ? 'text/css' : 'font/woff2';
      return send(res, 200, type, readFileSync(new URL(pathname.slice('/fonts/'.length), FONTS)));
    }
    if (req.method === 'GET' && pathname === '/api/items') {
      const { launchDate, items } = load();
      return json(res, 200, { launchDate, items, cards: CARD_BY_ID, today: dayNumber(new Date()) });
    }
    if (req.method === 'POST' && pathname === '/api/save') {
      const { seeds } = JSON.parse(await readBody(req));
      if (!seeds || typeof seeds !== 'object') throw new Error('Nothing to save.');
      return json(res, 200, { ok: true, changed: save(seeds) });
    }
    send(res, 404, 'text/plain', 'Not found');
  } catch (err) {
    json(res, 400, { ok: false, error: err.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Start-dot picker: http://localhost:${PORT}`));
