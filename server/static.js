// Serves the files in public/: compressed when the browser accepts it, cached with an ETag so a
// repeat visit only asks "has it changed?", and sent with security headers on every response.

import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { brotliCompressSync, gzipSync, constants as Z } from 'node:zlib';
import { extname, join, normalize, sep } from 'node:path';

export const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
const TEXT = new Set(['.html', '.css', '.js', '.json', '.txt', '.webmanifest', '.svg']);

// What the page may load, and from where. Inline scripts and styles are part of the page's design
// (the intro decides before first paint), so they stay allowed. Everything else, fonts and
// libraries included, comes from this site only: no visitor's address goes to a third party.
export const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

// Pages, scripts and styles change with each release and have no version in their names, so the
// browser checks them every time (a cheap 304 when nothing changed). Images, videos and vendored
// libraries rarely change, so they can sit in the cache for a day.
function cacheControl(path) {
  if (/[\\/](img|video|vendor)[\\/]/.test(path) || path.endsWith('favicon.svg')) return 'public, max-age=86400';
  return 'no-cache';
}

const NOT_FOUND = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Not found · The Psychic Plane</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#2a1c13;color:#1b1b1b;font:17px/1.5 Georgia,serif}
main{max-width:420px;margin:16px;padding:28px 30px;background:#f3eee2;box-shadow:0 20px 40px -12px #000c;text-align:center}
h1{margin:0 0 8px;font-size:1.6rem}a{color:#b3261e;font-weight:700}</style></head>
<body><main><h1>Lost in the mail</h1><p>There’s no page at this address. It may have moved, or the link was mistyped.</p><p><a href="/">Back to the front page</a></p></main></body></html>`;

const etagOf = (body) => `"${createHash('sha1').update(body).digest('base64url').slice(0, 20)}"`;

function packed(body, compress, quality) {
  const entry = { body, etag: etagOf(body) };
  if (compress && body.length > 512) {
    entry.br = brotliCompressSync(body, { params: { [Z.BROTLI_PARAM_QUALITY]: quality } });
    entry.gzip = gzipSync(body, { level: quality >= 9 ? 9 : 6 });
  }
  return entry;
}

// renderHtml(text, req), when given, rewrites each HTML page per request (the link preview tags).
// The few distinct results are kept, compressed, so a repeat costs nothing.
export function createStatic(root, { renderHtml } = {}) {
  const cache = new Map(); // path -> { mtimeMs, size, body, gzip, br, etag }
  const rendered = new Map(); // rendered text -> packed entry (oldest dropped past MAX_RENDERED)
  const MAX_RENDERED = 200;

  async function load(path) {
    const info = await stat(path);
    if (!info.isFile()) throw new Error('not a file');
    const hit = cache.get(path);
    if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) return hit;
    const body = await readFile(path);
    const entry = { mtimeMs: info.mtimeMs, size: info.size, ...packed(body, TEXT.has(extname(path)), 10) };
    cache.set(path, entry);
    return entry;
  }

  function render(file, req) {
    const text = renderHtml(file.body.toString('utf8'), req);
    let entry = rendered.get(text);
    if (!entry) {
      entry = packed(Buffer.from(text, 'utf8'), true, 6);
      rendered.set(text, entry);
      if (rendered.size > MAX_RENDERED) rendered.delete(rendered.keys().next().value);
    }
    return entry;
  }

  return async function serve(req, res, pathname) {
    const headers = { ...SECURITY_HEADERS };
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...headers, Allow: 'GET, HEAD' });
      res.end();
      return;
    }
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { res.writeHead(400, headers); res.end(); return; }
    // Pages have clean addresses: /how-to-play serves how-to-play.html.
    const wanted = decoded === '/' ? 'index.html' : extname(decoded) ? decoded : decoded.replace(/\/+$/, '') + '.html';
    const path = normalize(join(root, wanted));
    if (path !== root && !path.startsWith(root + sep)) { res.writeHead(403, headers); res.end(); return; }
    let file;
    try { file = await load(path); } catch {
      res.writeHead(404, { ...headers, 'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : NOT_FOUND);
      return;
    }
    if (renderHtml && extname(path) === '.html') file = render(file, req);
    Object.assign(headers, {
      'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
      'Cache-Control': cacheControl(path),
      ETag: file.etag,
      Vary: 'Accept-Encoding',
    });
    if (req.headers['if-none-match'] === file.etag) { res.writeHead(304, headers); res.end(); return; }
    const accepts = String(req.headers['accept-encoding'] ?? '');
    let body = file.body;
    if (file.br && /\bbr\b/.test(accepts)) { body = file.br; headers['Content-Encoding'] = 'br'; }
    else if (file.gzip && /\bgzip\b/.test(accepts)) { body = file.gzip; headers['Content-Encoding'] = 'gzip'; }
    else {
      // Uncompressed bodies answer a single byte range: browsers fetch videos in pieces, and
      // Safari won't play one from a server that can't.
      headers['Accept-Ranges'] = 'bytes';
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? '').trim());
      if (range && (range[1] || range[2])) {
        const size = body.length;
        const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        if (start > end) {
          res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
          res.end();
          return;
        }
        body = body.subarray(start, end + 1);
        headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
        headers['Content-Length'] = body.length;
        res.writeHead(206, headers);
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}
