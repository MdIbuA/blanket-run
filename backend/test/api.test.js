import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.DDB_PORT = '4599';
process.env.DDB_ENDPOINT = 'http://127.0.0.1:4599';
process.env.TABLE_NAME = 'BlanketRunTest';

const { startLocalDb, createTable } = await import('../src/local.js');
const svc = await import('../src/service.js');
const { seedData } = await import('../src/seed.js');
const { handler } = await import('../src/handler.js');
const { LEASE_MS } = await import('../src/domain.js');

let db;
before(async () => { db = await startLocalDb(4599); await createTable(); });
after(() => db.close());
beforeEach(async () => { await svc.deleteAll(); await svc.writeAll(seedData()); });

const vol = (n) => ({ id: `vol-${n}`, name: `Volunteer ${n}` });

async function call(method, path, { body, v } = {}) {
  const res = await handler({
    rawPath: path,
    requestContext: { http: { method } },
    headers: v ? { 'x-volunteer-id': v.id, 'x-volunteer-name': v.name } : {},
    body: body && JSON.stringify(body),
  });
  return { status: res.statusCode, body: JSON.parse(res.body || '{}') };
}

test('25 volunteers claim the same bundle at once: exactly one wins', async () => {
  const results = await Promise.all(
    Array.from({ length: 25 }, (_, i) => call('POST', '/bundles/b_kb1/claim', { v: vol(i), body: { claimId: `c-${i}`, needId: 'n_k_blanket' } })),
  );
  const winners = results.filter((r) => r.status === 200);
  const losers = results.filter((r) => r.status === 409);
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 24);
  assert.equal(losers[0].body.error.code, 'ALREADY_CLAIMED');
  // Losers are pointed at the next best bundle instead of a dead end.
  assert.ok(losers[0].body.error.alternatives.length > 0);
  assert.ok(losers[0].body.error.alternatives.every((a) => a.bundle.id !== 'b_kb1' && a.bundle.itemType === 'blanket'));
});

test('retrying a claim with the same claimId is idempotent, not a conflict', async () => {
  const v = vol('retry');
  const first = await call('POST', '/bundles/b_hk1/claim', { v, body: { claimId: 'same' } });
  const again = await call('POST', '/bundles/b_hk1/claim', { v, body: { claimId: 'same' } });
  assert.equal(first.status, 200);
  assert.equal(again.status, 200);
  assert.equal(again.body.replay, true);
  // A different claimId from the same person is a genuine second claim attempt.
  const other = await call('POST', '/bundles/b_hk1/claim', { v, body: { claimId: 'different' } });
  assert.equal(other.status, 409);
});

test('an expired claim lease frees the bundle for someone else', async () => {
  const t0 = Date.now();
  await svc.claimBundle('b_lj1', { claimId: 'a' }, vol('slow'), t0);
  await assert.rejects(svc.claimBundle('b_lj1', { claimId: 'b' }, vol('fast'), t0 + 1000), { status: 409 });
  const later = t0 + LEASE_MS + 1000;
  const res = await svc.claimBundle('b_lj1', { claimId: 'b' }, vol('fast'), later);
  assert.equal(res.bundle.claimedBy, 'vol-fast');
  // The original claimer can no longer pick it up.
  await assert.rejects(svc.pickupBundle('b_lj1', vol('slow'), later), { code: 'NOT_YOUR_CLAIM' });
});

test('only the claimer can pick up and deliver, and in order', async () => {
  const v = vol('a');
  await call('POST', '/bundles/b_kb1/claim', { v, body: { claimId: 'x', needId: 'n_k_blanket' } });
  assert.equal((await call('POST', '/bundles/b_kb1/pickup', { v: vol('b') })).body.error.code, 'NOT_YOUR_CLAIM');
  assert.equal((await call('POST', '/bundles/b_kb1/deliver', { v, body: {} })).body.error.code, 'WRONG_STATE');
  assert.equal((await call('POST', '/bundles/b_kb1/pickup', { v })).status, 200);
  const d = await call('POST', '/bundles/b_kb1/deliver', { v, body: {} });
  assert.equal(d.status, 200);
  assert.equal(d.body.status, 'DELIVERED');
  // Delivered bundles count toward the need (derived, not a stored counter).
  const state = (await call('GET', '/state', { v })).body;
  const need = state.needs.find((n) => n.id === 'n_k_blanket');
  assert.equal(need.fulfilled, 30);
  assert.equal(need.pledged, 20); // the seeded in-transit bundle
  assert.equal(need.open, 10);
});

test('claim pledges count against a need, releasing gives them back', async () => {
  const v = vol('p');
  const before = (await call('GET', '/state')).body.needs.find((n) => n.id === 'n_s_blanket');
  await call('POST', '/bundles/b_lj1/claim', { v, body: { claimId: 'p1', needId: 'n_s_blanket' } });
  const during = (await call('GET', '/state')).body.needs.find((n) => n.id === 'n_s_blanket');
  assert.equal(during.open, before.open - 25);
  await call('POST', '/bundles/b_lj1/release', { v });
  const afterRelease = (await call('GET', '/state')).body.needs.find((n) => n.id === 'n_s_blanket');
  assert.equal(afterRelease.open, before.open);
});

test('a shelter cutting its need mid-route warns the volunteer and suggests a reroute', async () => {
  const v = vol('road');
  await call('POST', '/bundles/b_kb1/claim', { v, body: { claimId: 'r1', needId: 'n_s_blanket' } });
  await call('POST', '/bundles/b_kb1/pickup', { v });
  const need = (await call('GET', '/state')).body.needs.find((n) => n.id === 'n_s_blanket');
  const upd = await call('PATCH', '/needs/n_s_blanket', { v: vol('desk'), body: { requested: 10, expectedVersion: need.version } });
  assert.equal(upd.status, 200);

  const state = (await call('GET', '/state', { v })).body;
  assert.equal(state.warnings.length, 1);
  const w = state.warnings[0];
  assert.equal(w.kind, 'PARTLY_NEEDED');
  assert.equal(w.usable, 10);
  assert.ok(w.reroute.length > 0);
  assert.ok(w.reroute.every((r) => r.shelterId !== 's_saraikalekhan'));

  // Deliver to the suggested shelter instead: it counts against that shelter's need.
  const target = w.reroute[0];
  const d = await call('POST', '/bundles/b_kb1/deliver', { v, body: { shelterId: target.shelterId } });
  assert.equal(d.body.needId, target.needId);
});

test('two coordinators editing the same need: the stale one gets a 409 with the latest', async () => {
  const a = await call('PATCH', '/needs/n_n_jacket', { v: vol('desk1'), body: { requested: 20, expectedVersion: 1 } });
  const b = await call('PATCH', '/needs/n_n_jacket', { v: vol('desk2'), body: { requested: 50, expectedVersion: 1 } });
  assert.equal(a.status, 200);
  assert.equal(b.status, 409);
  assert.equal(b.body.error.code, 'STALE_NEED');
  assert.equal(b.body.error.need.requested, 20);
});

test('input validation', async () => {
  assert.equal((await call('POST', '/bundles', { v: vol('d'), body: { pointId: 'p_rohini', itemType: 'tv', qty: 1 } })).status, 400);
  assert.equal((await call('POST', '/bundles', { v: vol('d'), body: { pointId: 'p_rohini', itemType: 'blanket', qty: -3 } })).status, 400);
  assert.equal((await call('POST', '/bundles/b_hk1/claim', { body: { claimId: 'x' } })).status, 400); // no volunteer
  assert.equal((await call('POST', '/bundles/b_hk2/claim', { v: vol('d'), body: { claimId: 'x', needId: 'n_k_blanket' } })).status, 400); // sweater vs blanket need
  assert.equal((await call('POST', '/bundles/nope/claim', { v: vol('d'), body: { claimId: 'x' } })).status, 404);
  const ok = await call('POST', '/bundles', { v: vol('d'), body: { pointId: 'p_rohini', itemType: 'blanket', qty: 12 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, 'AVAILABLE');
});

test('matches rank right-type available bundles, closest and best-fitting first', async () => {
  const r = await call('GET', '/needs/n_p_kids/matches');
  assert.equal(r.status, 200);
  assert.ok(r.body.matches.length >= 2);
  assert.ok(r.body.matches.every((m) => m.bundle.itemType === 'jacket_kids' && m.bundle.status === 'AVAILABLE'));
  assert.ok(r.body.matches[0].score >= r.body.matches[1].score);
});

test('over-pledged need: only the latest claimer is rerouted, earlier ones keep their slot', async () => {
  const t0 = Date.now();
  // Need n_s_blanket asks for 45. Two claims: 30 then 25 = 55, so 10 over.
  await svc.claimBundle('b_kb1', { claimId: 'e1', needId: 'n_s_blanket' }, vol('early'), t0);
  await svc.claimBundle('b_lj1', { claimId: 'l1', needId: 'n_s_blanket' }, vol('late'), t0 + 1000);
  const early = await svc.getState(vol('early'), t0 + 2000);
  const late = await svc.getState(vol('late'), t0 + 2000);
  assert.equal(early.warnings.length, 0);
  assert.equal(late.warnings.length, 1);
  assert.equal(late.warnings[0].usable, 15);
});

test('admin seeding only via direct invoke, never over HTTP', async () => {
  assert.equal((await call('POST', '/admin/reset')).status, 404);
  assert.deepEqual(await handler({ admin: 'seed-if-empty' }), { seeded: false, reason: 'already has data' });
  await svc.deleteAll();
  assert.deepEqual(await handler({ admin: 'seed-if-empty' }), { seeded: true });
  assert.deepEqual(await handler({ admin: 'reset' }), { seeded: true });
});

test('state includes my delivery history and contributor totals (derived from delivered bundles)', async () => {
  const v = vol('hist');
  await call('POST', '/bundles/b_rh1/claim', { v, body: { claimId: 'h1', needId: 'n_k_blanket' } });
  await call('POST', '/bundles/b_rh1/pickup', { v });
  await call('POST', '/bundles/b_rh1/deliver', { v, body: {} });
  const s = (await call('GET', '/state', { v })).body;
  assert.equal(s.myHistory.length, 1);
  assert.equal(s.myHistory[0].id, 'b_rh1');
  const me = s.contributors.find((c) => c.id === 'vol-hist');
  assert.deepEqual([me.deliveries, me.items, me.shelters], [1, 18, 1]);
  const aarav = s.contributors.find((c) => c.name === 'Aarav');
  assert.equal(aarav.items, 40); // two seeded deliveries
  assert.equal((await call('GET', '/state')).body.myHistory.length, 0); // anonymous
});
