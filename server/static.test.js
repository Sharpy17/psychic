import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createStatic } from './static.js';

const root = mkdtempSync(join(tmpdir(), 'pp-static-'));
writeFileSync(join(root, 'index.html'), `<!doctype html><p>${'front page '.repeat(100)}</p>`);
writeFileSync(join(root, 'tiny.css'), 'p{}');
writeFileSync(join(root, 'page-two.html'), '<!doctype html><p>page two</p>');
writeFileSync(join(root, 'clip.mp4'), Buffer.from('0123456789'));
const serve = createStatic(root);

// A stand-in for http.ServerResponse that records what was sent.
function call(path, headers = {}, method = 'GET') {
  const res = { status: 0, headers: {}, body: null,
    writeHead(status, h) { this.status = status; this.headers = h ?? {}; },
    end(body) { this.body = body ?? null; } };
  return serve({ method, headers }, res, path).then(() => res);
}

test('serves index.html for / with security headers and an ETag', async () => {
  const res = await call('/');
  assert.equal(res.status, 200);
  assert.match(res.headers['Content-Type'], /text\/html/);
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.match(res.headers['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.equal(res.headers['Cache-Control'], 'no-cache');
  assert.ok(res.headers.ETag);
});

test('compresses text for browsers that accept it, but not tiny files', async () => {
  const gz = await call('/', { 'accept-encoding': 'gzip' });
  assert.equal(gz.headers['Content-Encoding'], 'gzip');
  assert.match(gunzipSync(gz.body).toString(), /front page/);
  const br = await call('/', { 'accept-encoding': 'gzip, br' });
  assert.equal(br.headers['Content-Encoding'], 'br');
  const tiny = await call('/tiny.css', { 'accept-encoding': 'br' });
  assert.equal(tiny.headers['Content-Encoding'], undefined);
});

test('answers 304 when the browser already has this version', async () => {
  const first = await call('/');
  const again = await call('/', { 'if-none-match': first.headers.ETag });
  assert.equal(again.status, 304);
  assert.equal(again.body, null);
});

test('serves a page at its clean address, without .html', async () => {
  const res = await call('/page-two');
  assert.equal(res.status, 200);
  assert.match(res.headers['Content-Type'], /text\/html/);
  assert.equal((await call('/page-two/')).status, 200);
  assert.equal((await call('/no-such-page')).status, 404);
});

test('answers byte ranges for uncompressed files, as video players ask', async () => {
  const whole = await call('/clip.mp4');
  assert.equal(whole.status, 200);
  assert.equal(whole.headers['Content-Type'], 'video/mp4');
  assert.equal(whole.headers['Accept-Ranges'], 'bytes');
  const part = await call('/clip.mp4', { range: 'bytes=2-5' });
  assert.equal(part.status, 206);
  assert.equal(part.headers['Content-Range'], 'bytes 2-5/10');
  assert.equal(part.body.toString(), '2345');
  assert.equal((await call('/clip.mp4', { range: 'bytes=7-' })).body.toString(), '789');
  assert.equal((await call('/clip.mp4', { range: 'bytes=-3' })).body.toString(), '789');
  assert.equal((await call('/clip.mp4', { range: 'bytes=0-99' })).headers['Content-Range'], 'bytes 0-9/10');
  const past = await call('/clip.mp4', { range: 'bytes=10-' });
  assert.equal(past.status, 416);
  assert.equal(past.headers['Content-Range'], 'bytes */10');
  // a compressed answer is the whole file, never a slice of the compressed bytes
  const packedPage = await call('/', { 'accept-encoding': 'br', range: 'bytes=0-9' });
  assert.equal(packedPage.status, 200);
  assert.equal(packedPage.headers['Accept-Ranges'], undefined);
});

test('refuses paths outside public/, other methods, and missing files', async () => {
  assert.equal((await call('/..%2F..%2Fsecret')).status, 403);
  assert.equal((await call('/', {}, 'POST')).status, 405);
  const missing = await call('/nope.js');
  assert.equal(missing.status, 404);
  assert.match(String(missing.body), /Lost in the mail/);
});
