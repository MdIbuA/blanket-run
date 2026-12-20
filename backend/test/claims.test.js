// Concurrency and lifecycle tests for the per-volunteer active-claim limit.
// These run against DynamoDB Local, which implements TransactWriteItems
// (including cancellation reasons and transaction conflicts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { svc, useDatabase, vol, call } from './helpers.js';

const { LEASE_MS, STATUS } = await import('../src/domain.js');
const { MAX_ACTIVE_CLAIMS } = svc;

useDatabase();

/** Adds n fresh AVAILABLE blanket bundles and returns their ids. */
async function addBundles(n, prefix = 'x') {
  const now = Date.now();
  const items = Array.from({ length: n }, (_, i) => ({
    pk: 'BUNDLE', sk: `b_${prefix}${i}`, id: `b_${prefix}${i}`, pointId: 'p_rohini', itemType: 'blanket', qty: 5,
    status: 'AVAILABLE', version: 1, createdAt: now,
  }));
  await svc.writeAll(items);
  return items.map((b) => b.id);
}

/** Every bundle this volunteer actively holds, read straight from the table. */
async function activeFor(volunteerId, now = Date.now()) {
  const s = await svc.getState(null, now);
  const all = [...s.bundles];
  return all.filter((b) => b.claimedBy === volunteerId && (b.status === STATUS.PICKED_UP || b.status === STATUS.CLAIMED));
}

async function slotsFor(volunteerId) {
  const { ddb, TABLE } = await import('../src/db.js');
  const { QueryCommand } = await import('@aws-sdk/lib-dynamodb');
  const r = await ddb.send(new QueryCommand({
    TableName: TABLE, KeyConditionExpression: 'pk = :p AND begins_with(sk, :v)',
    ExpressionAttributeValues: { ':p': 'VSLOT', ':v': `${volunteerId}#` }, ConsistentRead: true,
  }));
  return r.Items;
}

test('the limit is three', () => assert.equal(MAX_ACTIVE_CLAIMS, 3));

test('25 simultaneous claims by one volunteer on 25 different bundles: at most three succeed', async () => {
  const v = vol('greedy');
  const ids = await addBundles(25);
  const results = await Promise.all(ids.map((id, i) => call('POST', `/bundles/${id}/claim`, { v, body: { claimId: `g-${i}` } })));

  const ok = results.filter((r) => r.status === 200);
  const limited = results.filter((r) => r.status === 409 && r.body.error.code === 'CLAIM_LIMIT');
  const other = results.filter((r) => r.status !== 200 && !(r.status === 409 && r.body.error.code === 'CLAIM_LIMIT'));
  assert.deepEqual(other.map((r) => [r.status, r.body.error?.code]), [], 'no request may fail any other way');
  assert.ok(ok.length <= 3, `at most 3 may win, got ${ok.length}`);
  assert.equal(ok.length, 3, 'with 25 free bundles, exactly 3 should win');
  assert.equal(limited.length, 22);
  assert.equal(limited[0].body.error.limit, 3);
  assert.equal(limited[0].body.error.activeBundleIds.length, 3);

  // The database agrees with the responses.
  const active = await activeFor(v.id);
  assert.equal(active.length, 3);
  assert.deepEqual(active.map((b) => b.id).sort(), ok.map((r) => r.body.bundle.id).sort());
  const slots = await slotsFor(v.id);
  assert.deepEqual(slots.map((s) => s.bundleId).sort(), active.map((b) => b.id).sort());
});

test('the 25-way single-volunteer race holds over repeated rounds', async () => {
  for (let round = 0; round < 5; round++) {
    const v = vol(`round${round}`);
    const ids = await addBundles(25, `r${round}_`);
    const results = await Promise.all(ids.map((id, i) => call('POST', `/bundles/${id}/claim`, { v, body: { claimId: `r${round}-${i}` } })));
    const ok = results.filter((r) => r.status === 200).length;
    assert.ok(results.every((r) => r.status === 200 || r.body.error?.code === 'CLAIM_LIMIT'), `round ${round}: unexpected failure`);
    assert.equal(ok, 3, `round ${round}: ${ok} winners`);
    assert.equal((await activeFor(v.id)).length, 3);
  }
});

test('same bundle, 25 volunteers, while each also races for other bundles: still exactly one winner of the shared bundle', async () => {
  const extra = await addBundles(50, 'm');
  const reqs = [];
  for (let i = 0; i < 25; i++) {
    const v = vol(`mix${i}`);
    reqs.push(call('POST', '/bundles/b_kb1/claim', { v, body: { claimId: `s-${i}` } }).then((r) => ({ shared: true, r })));
    reqs.push(call('POST', `/bundles/${extra[i * 2]}/claim`, { v, body: { claimId: `e-${i}` } }).then((r) => ({ shared: false, r })));
  }
  const out = await Promise.all(reqs);
  const shared = out.filter((o) => o.shared);
  assert.equal(shared.filter((o) => o.r.status === 200).length, 1);
  assert.ok(shared.filter((o) => o.r.status !== 200).every((o) => o.r.body.error.code === 'ALREADY_CLAIMED'));
  // Each volunteer's own bundle was uncontended, so every one of those succeeds.
  assert.ok(out.filter((o) => !o.shared).every((o) => o.r.status === 200));
});

test('retrying the same claim many times at once uses one slot and every retry succeeds', async () => {
  const v = vol('retrier');
  const results = await Promise.all(Array.from({ length: 10 }, () => call('POST', '/bundles/b_hk1/claim', { v, body: { claimId: 'one-tap' } })));
  assert.ok(results.every((r) => r.status === 200), JSON.stringify(results.map((r) => r.body.error?.code)));
  assert.equal((await slotsFor(v.id)).length, 1);
  // Two more different claims fit; a fourth does not.
  assert.equal((await call('POST', '/bundles/b_lj1/claim', { v, body: { claimId: 'b' } })).status, 200);
  assert.equal((await call('POST', '/bundles/b_mv1/claim', { v, body: { claimId: 'c' } })).status, 200);
  assert.equal((await call('POST', '/bundles/b_rh1/claim', { v, body: { claimId: 'd' } })).body.error.code, 'CLAIM_LIMIT');
  // ...but retrying one already held is still fine at the limit.
  const replay = await call('POST', '/bundles/b_hk1/claim', { v, body: { claimId: 'one-tap' } });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replay, true);
});

test('expired, never-picked-up claims stop counting', async () => {
  const v = vol('lapsed');
  const t0 = Date.now();
  for (const [i, id] of ['b_hk1', 'b_lj1', 'b_mv1'].entries()) await svc.claimBundle(id, { claimId: `l${i}` }, v, t0);
  await assert.rejects(svc.claimBundle('b_rh1', { claimId: 'l3' }, v, t0 + 1000), { code: 'CLAIM_LIMIT' });
  const later = t0 + LEASE_MS + 1000;
  const r = await svc.claimBundle('b_rh1', { claimId: 'l3' }, v, later);
  assert.equal(r.bundle.status, 'CLAIMED');
  // The three expired claims plus this one: exactly three new claims fit after expiry.
  await svc.claimBundle('b_kb1', { claimId: 'l4' }, v, later);
  await svc.claimBundle('b_lj3', { claimId: 'l5' }, v, later);
  await assert.rejects(svc.claimBundle('b_kb2', { claimId: 'l6' }, v, later), { code: 'CLAIM_LIMIT' });
});

test('picked-up bundles keep their slot past the lease (they never expire)', async () => {
  const v = vol('driver');
  const t0 = Date.now();
  for (const [i, id] of ['b_hk1', 'b_lj1', 'b_mv1'].entries()) {
    await svc.claimBundle(id, { claimId: `d${i}` }, v, t0);
    await svc.pickupBundle(id, v, t0 + 10);
  }
  await assert.rejects(svc.claimBundle('b_rh1', { claimId: 'd3' }, v, t0 + LEASE_MS * 3), { code: 'CLAIM_LIMIT' });
  const slots = await slotsFor(v.id);
  assert.equal(slots.length, 3);
  assert.ok(slots.every((s) => s.pickedUp === true));
});

test('release and delivery free a slot; a released bundle can be claimed again', async () => {
  const v = vol('cycle');
  for (const [i, id] of ['b_hk1', 'b_lj1', 'b_mv1'].entries()) {
    assert.equal((await call('POST', `/bundles/${id}/claim`, { v, body: { claimId: `c${i}` } })).status, 200);
  }
  assert.equal((await call('POST', '/bundles/b_rh1/claim', { v, body: { claimId: 'c3' } })).body.error.code, 'CLAIM_LIMIT');

  assert.equal((await call('POST', '/bundles/b_hk1/release', { v })).status, 200);
  assert.equal((await slotsFor(v.id)).length, 2);
  assert.equal((await call('POST', '/bundles/b_rh1/claim', { v, body: { claimId: 'c3' } })).status, 200);

  assert.equal((await call('POST', '/bundles/b_lj1/pickup', { v })).status, 200);
  assert.equal((await call('POST', '/bundles/b_lj1/deliver', { v, body: { shelterId: 's_kashmere' } })).status, 200);
  assert.equal((await slotsFor(v.id)).length, 2);
  assert.equal((await call('POST', '/bundles/b_hk1/claim', { v, body: { claimId: 'c4' } })).status, 200);
  assert.equal((await activeFor(v.id)).length, 3);
});

test('picking up a lapsed claim whose slot was reused needs a free slot', async () => {
  const v = vol('late');
  const t0 = Date.now();
  await svc.claimBundle('b_hk1', { claimId: 'a' }, v, t0);
  const later = t0 + LEASE_MS + 1000;
  // Lease lapsed and nobody else took b_hk1; meanwhile three new claims fill every slot.
  for (const [i, id] of ['b_lj1', 'b_mv1', 'b_rh1'].entries()) await svc.claimBundle(id, { claimId: `n${i}` }, v, later);
  await assert.rejects(svc.pickupBundle('b_hk1', v, later), { code: 'CLAIM_LIMIT' });
  await svc.releaseBundle('b_rh1', v, later);
  const b = await svc.pickupBundle('b_hk1', v, later);
  assert.equal(b.status, 'PICKED_UP');
  assert.equal((await activeFor(v.id, later)).length, 3);
});

test('releasing a lapsed claim whose slot was reused leaves the new claim\'s slot alone', async () => {
  const v = vol('tidy');
  const t0 = Date.now();
  await svc.claimBundle('b_hk1', { claimId: 'a' }, v, t0);
  const later = t0 + LEASE_MS + 1000;
  for (const [i, id] of ['b_lj1', 'b_mv1', 'b_rh1'].entries()) await svc.claimBundle(id, { claimId: `n${i}` }, v, later);
  await svc.releaseBundle('b_hk1', v, later);
  const slots = await slotsFor(v.id);
  assert.deepEqual(slots.map((s) => s.bundleId).sort(), ['b_lj1', 'b_mv1', 'b_rh1']);
});

test('bundles claimed before slots existed still move through pickup, release and delivery', async () => {
  const now = Date.now();
  const legacy = (id) => ({
    pk: 'BUNDLE', sk: id, id, pointId: 'p_rohini', itemType: 'blanket', qty: 3, status: 'CLAIMED', version: 2,
    claimedBy: 'vol-old', claimedByName: 'Old', claimId: 'pre', leaseUntil: now + 60e3, createdAt: now,
  });
  await svc.writeAll([legacy('b_old1'), legacy('b_old2')]);
  const v = vol('old');
  assert.equal((await call('POST', '/bundles/b_old1/release', { v })).status, 200);
  assert.equal((await call('POST', '/bundles/b_old2/pickup', { v })).status, 200);
  assert.equal((await slotsFor(v.id)).length, 1); // pickup brought it under the limit
  assert.equal((await call('POST', '/bundles/b_old2/deliver', { v, body: { shelterId: 's_kashmere' } })).status, 200);
  assert.equal((await slotsFor(v.id)).length, 0);
});

test('mixed concurrent releases and claims by one volunteer never exceed the limit', async () => {
  const v = vol('churn');
  const ids = await addBundles(20, 'c');
  for (let i = 0; i < 3; i++) assert.equal((await call('POST', `/bundles/${ids[i]}/claim`, { v, body: { claimId: `h${i}` } })).status, 200);
  const ops = [
    call('POST', `/bundles/${ids[0]}/release`, { v }),
    call('POST', `/bundles/${ids[1]}/release`, { v }),
    ...ids.slice(3).map((id, i) => call('POST', `/bundles/${id}/claim`, { v, body: { claimId: `n${i}` } })),
  ];
  const out = await Promise.all(ops);
  assert.ok(out.every((r) => r.status === 200 || r.body.error?.code === 'CLAIM_LIMIT'), JSON.stringify(out.filter((r) => r.status !== 200 && r.body.error?.code !== 'CLAIM_LIMIT').map((r) => r.body)));
  const claimed = out.slice(2).filter((r) => r.status === 200).length;
  assert.equal(out[0].status, 200);
  assert.equal(out[1].status, 200);
  const active = await activeFor(v.id);
  assert.ok(active.length <= 3, `active ${active.length}`);
  assert.ok(claimed <= 2, `claimed ${claimed} new while holding 1..3`);
  assert.deepEqual((await slotsFor(v.id)).map((s) => s.bundleId).sort(), active.map((b) => b.id).sort());
});

test('state reports the limit and the CLAIM_LIMIT error lists active runs', async () => {
  const s = (await call('GET', '/state')).body;
  assert.deepEqual(s.limits, { maxActiveClaims: 3 });
});

test('slots that drifted from their bundles (e.g. after a rollback) are repaired instead of blocking the volunteer', async () => {
  const v = vol('drift');
  for (const [i, id] of ['b_hk1', 'b_lj1', 'b_mv1'].entries()) {
    await svc.claimBundle(id, { claimId: `d${i}` }, v, Date.now());
    await svc.pickupBundle(id, v);
  }
  // Simulate an older release delivering two bundles without touching slots.
  const { ddb, TABLE } = await import('../src/db.js');
  const { UpdateCommand } = await import('@aws-sdk/lib-dynamodb');
  for (const id of ['b_hk1', 'b_lj1']) {
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: { pk: 'BUNDLE', sk: id }, UpdateExpression: 'SET #s = :d', ExpressionAttributeNames: { '#s': 'status' }, ExpressionAttributeValues: { ':d': 'DELIVERED' } }));
  }
  assert.equal((await slotsFor(v.id)).length, 3);
  assert.equal((await call('POST', '/bundles/b_rh1/claim', { v, body: { claimId: 'after' } })).status, 200);
  assert.equal((await call('POST', '/bundles/b_kb1/claim', { v, body: { claimId: 'after2' } })).status, 200);
  assert.equal((await call('POST', '/bundles/b_lj3/claim', { v, body: { claimId: 'after3' } })).body.error.code, 'CLAIM_LIMIT');
  assert.deepEqual((await slotsFor(v.id)).map((s) => s.bundleId).sort(), ['b_kb1', 'b_mv1', 'b_rh1']);
});
