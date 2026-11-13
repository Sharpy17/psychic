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

// The visitor's address. Behind a reverse proxy (TRUST_PROXY=1) the first X-Forwarded-For entry is
// the real visitor; without one, that header could be forged, so the socket's own address is used.
export function clientIp({ headers = {}, address = '' }, trustProxy = false) {
  if (trustProxy) {
    const forwarded = String(headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return String(address).replace(/^::ffff:/, '');
}
