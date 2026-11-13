import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { originOf, renderPage } from './page.js';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const meta = (page, property) => page.match(new RegExp(`<meta property="${property}" content="([^"]*)"`))?.[1];

test('fills in the site address everywhere', () => {
  const page = renderPage(html, { origin: 'https://psychic.example' });
  assert.ok(!page.includes('{{ORIGIN}}'));
  assert.equal(meta(page, 'og:image'), 'https://psychic.example/img/og-card.jpg');
  assert.equal(meta(page, 'og:url'), 'https://psychic.example/');
  assert.match(page, /<link rel="canonical" href="https:\/\/psychic.example\/">/);
});

test('an invite link gets its own title, whether or not the room exists', () => {
  const page = renderPage(html, { origin: 'https://psychic.example', room: 'xdna' });
  assert.equal(meta(page, 'og:title'), 'You’re invited to room XDNA on The Psychic Plane');
  assert.match(meta(page, 'og:description'), /room XDNA/);
  assert.equal(meta(page, 'og:url'), 'https://psychic.example/?room=XDNA');
});

test('anything that is not a room code is ignored, so nothing can be injected', () => {
  for (const room of ['"><script>', 'ABCDE', 'IO01', '']) {
    const page = renderPage(html, { origin: 'http://localhost', room });
    assert.equal(meta(page, 'og:title'), 'The Psychic Plane: read your friends’ minds by mail');
  }
});

test('the origin: PUBLIC_URL first, then a clean Host header, never a forged one', () => {
  const req = (headers) => ({ headers });
  assert.equal(originOf(req({ host: 'evil.test' }), { publicUrl: 'https://psychic.example/' }), 'https://psychic.example');
  assert.equal(originOf(req({ host: 'localhost:4100' })), 'http://localhost:4100');
  assert.equal(originOf(req({ host: 'a.test"><script>' })), 'http://localhost');
  assert.equal(originOf(req({ host: 'internal:4100', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'psychic.example' }), { trustProxy: true }), 'https://psychic.example');
  assert.equal(originOf(req({ host: 'psychic.example', 'x-forwarded-proto': 'https' })), 'http://psychic.example', 'headers from a client are not trusted without a proxy');
});
