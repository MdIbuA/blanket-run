// Write throttling: per volunteer id and per source IP, enforced in DynamoDB.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { useDatabase, vol, call } from './helpers.js';

useDatabase();

afterEach(() => {
  process.env.RATE_VOLUNTEER_PER_MIN = '100000';
  process.env.RATE_IP_PER_MIN = '100000';
});

// The counters use one-minute windows; don't start a test in the last 3s of one.
async function awayFromMinuteBoundary() {
  const into = Date.now() % 60_000;
  if (into > 57_000) await new Promise((r) => setTimeout(r, 60_000 - into + 50));
}

let n = 0;
const fresh = () => vol(`rl${Date.now()}${n++}`);

test('one volunteer gets 429 with Retry-After past the per-minute write budget', async () => {
  await awayFromMinuteBoundary();
  process.env.RATE_VOLUNTEER_PER_MIN = '5';
  const v = fresh();
  const statuses = [];
  for (let i = 0; i < 7; i++) statuses.push((await call('POST', '/bundles/b_hk1/release', { v })).status);
  // The first 5 pass the throttle (and fail on business rules: not their claim); the rest are throttled.
  assert.deepEqual(statuses.slice(5), [429, 429]);
  assert.ok(statuses.slice(0, 5).every((s) => s !== 429));
  const r = await call('POST', '/bundles/b_hk1/release', { v });
  assert.equal(r.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(r.headers['retry-after']) >= 1 && Number(r.headers['retry-after']) <= 60);
  // Another volunteer is unaffected, and reads are never throttled.
  assert.notEqual((await call('POST', '/bundles/b_hk1/release', { v: fresh() })).status, 429);
  assert.equal((await call('GET', '/state', { v })).status, 200);
});

test('the limit holds under concurrency: 20 parallel writes, budget 5', async () => {
  await awayFromMinuteBoundary();
  process.env.RATE_VOLUNTEER_PER_MIN = '5';
  const v = fresh();
  const out = await Promise.all(Array.from({ length: 20 }, () => call('POST', '/bundles/b_hk1/release', { v })));
  assert.equal(out.filter((r) => r.status === 429).length, 15);
});

test('rotating volunteer ids does not escape the per-IP budget', async () => {
  await awayFromMinuteBoundary();
  process.env.RATE_IP_PER_MIN = '8';
  const ip = `203.0.113.${n++ % 250}`;
  const statuses = [];
  for (let i = 0; i < 10; i++) statuses.push((await call('POST', '/bundles/b_hk1/release', { v: fresh(), ip })).status);
  assert.deepEqual(statuses.slice(8), [429, 429]);
  assert.notEqual((await call('POST', '/bundles/b_hk1/release', { v: fresh(), ip: '198.51.100.7' })).status, 429);
});
