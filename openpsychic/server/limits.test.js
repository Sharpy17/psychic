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
  assert.equal(clientIp(req, 0), '10.0.0.1');
  assert.equal(clientIp(req, 2), '203.0.113.9');
  assert.equal(clientIp({ headers: {}, address: '::1' }, 1), '::1');
});

test('clientIp ignores addresses a visitor forges at the front of X-Forwarded-For', () => {
  // One proxy: it appends the address it saw, so only the last entry is real.
  const forged = { headers: { 'x-forwarded-for': '1.2.3.4, 9.9.9.9, 203.0.113.9' }, address: '10.0.0.1' };
  assert.equal(clientIp(forged, 1), '203.0.113.9');
  // Two proxies: the visitor is second from the right.
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9, 172.16.0.5' }, address: '10.0.0.1' }, 2), '203.0.113.9');
  // Fewer entries than proxies: the leftmost, which a proxy of ours wrote.
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '203.0.113.9' }, address: '10.0.0.1' }, 2), '203.0.113.9');
});

test('clientIp prefers a header the host fills in itself, and only behind a proxy', () => {
  const req = { headers: { 'fly-client-ip': '203.0.113.9', 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }, address: '10.0.0.1' };
  assert.equal(clientIp(req, 1, 'Fly-Client-IP'), '203.0.113.9');
  assert.equal(clientIp(req, 0, 'Fly-Client-IP'), '10.0.0.1');
  assert.equal(clientIp({ headers: { 'x-forwarded-for': '5.6.7.8' }, address: '10.0.0.1' }, 1, 'Fly-Client-IP'), '5.6.7.8');
});
