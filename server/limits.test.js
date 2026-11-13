import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLimiter, clientIp } from './limits.js';

test('a limiter allows a burst, then refuses until it refills', () => {
  let t = 0;
  const limit = createLimiter({ burst: 3, perMinute: 60, now: () => t });
  assert.equal(limit.take('a'), true);
  assert.equal(limit.take('a'), true);
  assert.equal(limit.take('a'), true);
  assert.equal(limit.take('a'), false);
  assert.equal(limit.take('b'), true, 'each visitor has their own bucket');
  t += 1_000; // one token a second
  assert.equal(limit.take('a'), true);
  assert.equal(limit.take('a'), false);
});

test('allows() checks without spending', () => {
  let t = 0;
  const limit = createLimiter({ burst: 1, perMinute: 1, now: () => t });
  assert.equal(limit.allows('a'), true);
  assert.equal(limit.allows('a'), true);
  assert.equal(limit.take('a'), true);
  assert.equal(limit.allows('a'), false);
});

test('sweep forgets buckets that are full again', () => {
  let t = 0;
  const limit = createLimiter({ burst: 2, perMinute: 60, now: () => t });
  limit.take('a');
  limit.sweep();
  assert.equal(limit.size, 1);
  t += 5_000;
  limit.sweep();
  assert.equal(limit.size, 0);
});

test('clientIp trusts X-Forwarded-For only behind a proxy', () => {
  const req = { headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }, address: '::ffff:10.0.0.1' };
  assert.equal(clientIp(req, false), '10.0.0.1');
  assert.equal(clientIp(req, true), '203.0.113.9');
  assert.equal(clientIp({ headers: {}, address: '::1' }, true), '::1');
});
