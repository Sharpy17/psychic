// Rate limits: token buckets keyed by a visitor (an IP address, or a socket). Each bucket holds up
// to `burst` tokens and refills at `perMinute`; an action spends one, and is refused when it's empty.
// Buckets that have refilled to full are forgotten, so memory stays small.

export function createLimiter({ burst, perMinute, now = () => Date.now() }) {
  const buckets = new Map(); // key -> { tokens, at }
  const rate = perMinute / 60_000; // tokens per ms

  function level(key, t) {
    const b = buckets.get(key);
    if (!b) return burst;
    return Math.min(burst, b.tokens + (t - b.at) * rate);
  }

  return {
    // Spends a token for `key`. Returns false (and spends nothing) when the bucket is empty.
    take(key, cost = 1) {
      const t = now();
      const tokens = level(key, t);
      if (tokens < cost) return false;
      buckets.set(key, { tokens: tokens - cost, at: t });
      return true;
    },
    // Whether `key` could spend a token now, without spending it.
    allows(key, cost = 1) {
      return level(key, now()) >= cost;
    },
    // Drops buckets that are full again. Run it now and then.
    sweep() {
      const t = now();
      for (const key of buckets.keys()) if (level(key, t) >= burst) buckets.delete(key);
    },
    get size() { return buckets.size; },
  };
}

// The visitor's address. A visitor can put anything in X-Forwarded-For before the request reaches
// us, so the left of the list can't be trusted: only the entries our own proxies add, on the right,
// can. `hops` is how many proxies sit in front of the server (TRUST_PROXY); the visitor is the entry
// that many from the right. With 0 the header is ignored and the socket's own address is used.
// `header`, when set, names a header the host fills in itself with the visitor's address (such as
// fly-client-ip or cf-connecting-ip), and wins over the list.
export function clientIp({ headers = {}, address = '' }, hops = 0, header = '') {
  const n = hops === true ? 1 : Math.max(0, Math.floor(Number(hops) || 0));
  if (n > 0) {
    const named = header ? String(headers[header.toLowerCase()] ?? '').trim() : '';
    if (named) return named.replace(/^::ffff:/, '');
    const list = String(headers['x-forwarded-for'] ?? '').split(',').map((e) => e.trim()).filter(Boolean);
    const forwarded = list[Math.max(0, list.length - n)];
    if (forwarded) return forwarded.replace(/^::ffff:/, '');
  }
  return String(address).replace(/^::ffff:/, '');
}
