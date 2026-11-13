// The front page, as each visitor (or link-preview robot) gets it: the preview tags need the site's
// full address, and an invite link (?room=CODE) gets its own title and description.

const ROOM_CODE = /^[A-HJ-NP-Z2-9]{4}$/; // engine.js's CODE_CHARS, four of them
const HOST = /^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/; // a plain host[:port]

// The address the page is served at. PUBLIC_URL wins (set it in production, so a forged Host header
// can't put another site's address in the tags); otherwise it's read from the request.
export function originOf(req, { publicUrl = '', trustProxy = false } = {}) {
  if (publicUrl) return publicUrl.replace(/\/+$/, '');
  const forwardedProto = trustProxy ? String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim() : '';
  const proto = forwardedProto === 'https' ? 'https' : 'http';
  const host = String((trustProxy && req.headers['x-forwarded-host']) || req.headers.host || '');
  return HOST.test(host) ? `${proto}://${host}` : 'http://localhost';
}

const metaContent = (html, property, value) =>
  html.replace(new RegExp(`(<meta property="${property}" content=")[^"]*(")`), `$1${value}$2`);

export function renderPage(html, { origin, room = '' }) {
  let out = html.replaceAll('{{ORIGIN}}', origin);
  const code = String(room).toUpperCase();
  if (ROOM_CODE.test(code)) {
    // Whether the room exists is never checked here: a preview must not tell anyone which codes are live.
    out = metaContent(out, 'og:url', `${origin}/?room=${code}`);
    out = metaContent(out, 'og:title', `You’re invited to room ${code} on The Psychic Plane`);
    out = metaContent(out, 'og:description', `Your friends are saving you a seat in room ${code}. One clue, one secret spot on the board, four rounds, and a ticket to the circus for the best mind-reader.`);
  }
  return out;
}
