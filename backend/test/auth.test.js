// Coordinator authentication and ownership, and anonymous volunteer access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { useDatabase, vol, coord, call } from './helpers.js';

const { PROTECTED_ROUTES, coordinatorFrom } = await import('../src/auth.js');

useDatabase();

const need = { shelterId: 's_saraikalekhan', itemType: 'thermal', requested: 10, urgency: 'high' };
const bundle = { pointId: 'p_rohini', itemType: 'blanket', qty: 4 };

test('coordinator routes refuse anonymous callers, including volunteers', async () => {
  for (const [m, p, body] of [['POST', '/needs', need], ['PATCH', '/needs/n_s_blanket', { requested: 5, expectedVersion: 1 }], ['POST', '/bundles', bundle], ['GET', '/me']]) {
    const anon = await call(m, p, { body });
    const asVolunteer = await call(m, p, { body, v: vol('sneaky') });
    assert.equal(anon.status, 401, `${m} ${p}`);
    assert.equal(asVolunteer.status, 401, `${m} ${p} as volunteer`);
    assert.equal(anon.body.error.code, 'UNAUTHENTICATED');
  }
});

test('paths that reach the Lambda through the anonymous proxy route are still checked', async () => {
  // In AWS, /api/needs and /needs/ match ANY /{proxy+} (no authorizer); the handler must refuse them itself.
  assert.equal((await call('POST', '/api/needs', { body: need })).status, 401);
  assert.equal((await call('POST', '/needs/', { body: need })).status, 401);
  assert.equal((await call('POST', '/api/bundles', { body: bundle })).status, 401);
});

test('shelter coordinators manage only their own shelter\'s needs', async () => {
  assert.equal((await call('POST', '/needs', { as: coord.shelterSK, body: need })).status, 200);
  const other = await call('POST', '/needs', { as: coord.shelterSK, body: { ...need, shelterId: 's_kashmere' } });
  assert.equal(other.status, 403);
  assert.equal(other.body.error.code, 'FORBIDDEN');

  assert.equal((await call('PATCH', '/needs/n_k_blanket', { as: coord.shelterSK, body: { requested: 1, expectedVersion: 1 } })).status, 403);
  assert.equal((await call('PATCH', '/needs/n_s_blanket', { as: coord.shelterOther, body: { requested: 1, expectedVersion: 1 } })).status, 403);
  const ok = await call('PATCH', '/needs/n_s_blanket', { as: coord.shelterSK, body: { requested: 40, expectedVersion: 1 } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.requested, 40);
  assert.equal(ok.body.updatedBy, 'u-sk');
});

test('a body cannot move a need to another shelter or bypass ownership', async () => {
  const r = await call('PATCH', '/needs/n_s_blanket', { as: coord.shelterSK, body: { requested: 7, expectedVersion: 1, shelterId: 's_kashmere' } });
  assert.equal(r.status, 200);
  assert.equal(r.body.shelterId, 's_saraikalekhan');
  assert.equal((await call('PATCH', '/needs/n_missing', { as: coord.shelterSK, body: { requested: 1, expectedVersion: 1 } })).status, 404);
});

test('donation coordinators log bundles only at their own point; roles do not cross over', async () => {
  assert.equal((await call('POST', '/bundles', { as: coord.donationRohini, body: bundle })).status, 200);
  assert.equal((await call('POST', '/bundles', { as: coord.donationRohini, body: { ...bundle, pointId: 'p_hauzkhas' } })).status, 403);
  assert.equal((await call('POST', '/bundles', { as: coord.shelterSK, body: bundle })).status, 403);
  assert.equal((await call('POST', '/needs', { as: coord.donationRohini, body: need })).status, 403);
});

test('admins can act on any shelter and point', async () => {
  assert.equal((await call('POST', '/needs', { as: coord.admin, body: { ...need, shelterId: 's_kashmere' } })).status, 200);
  assert.equal((await call('POST', '/bundles', { as: coord.admin, body: { ...bundle, pointId: 'p_hauzkhas' } })).status, 200);
  assert.equal((await call('PATCH', '/needs/n_k_blanket', { as: coord.admin, body: { requested: 2, expectedVersion: 1 } })).status, 200);
});

test('access tokens and claim-less contexts are not coordinators', () => {
  assert.equal(coordinatorFrom({ requestContext: { authorizer: { jwt: { claims: { ...coord.admin, token_use: 'access' } } } } }), null);
  assert.equal(coordinatorFrom({ requestContext: {} }), null);
  assert.equal(coordinatorFrom({ headers: { authorization: 'Bearer x' } }), null);
});

test('group and id-list claims parse in both shapes API Gateway produces', () => {
  const ctx = (claims) => ({ requestContext: { authorizer: { jwt: { claims } } } });
  const a = coordinatorFrom(ctx({ sub: 's', 'cognito:groups': ['shelter-coordinators', 'admins'], 'custom:shelter_ids': 's_a, s_b' }));
  assert.deepEqual([a.isAdmin, a.shelterIds], [true, ['s_a', 's_b']]);
  const b = coordinatorFrom(ctx({ sub: 's', 'cognito:groups': '[donation-coordinators]', 'custom:point_ids': 'p_x' }));
  assert.deepEqual([b.isAdmin, b.groups, b.pointIds], [false, ['donation-coordinators'], ['p_x']]);
});

test('GET /me echoes the verified coordinator', async () => {
  const r = await call('GET', '/me', { as: coord.shelterSK });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.coordinator.shelterIds, ['s_saraikalekhan']);
  assert.equal(r.body.coordinator.isAdmin, false);
});

test('volunteers stay anonymous: state, matches, claim, pickup and deliver need no sign-in', async () => {
  const v = vol('anon');
  assert.equal((await call('GET', '/state')).status, 200);
  assert.equal((await call('GET', '/needs/n_k_blanket/matches')).status, 200);
  assert.equal((await call('POST', '/bundles/b_hk1/claim', { v, body: { claimId: 'a1' } })).status, 200);
  assert.equal((await call('POST', '/bundles/b_hk1/pickup', { v })).status, 200);
  assert.equal((await call('POST', '/bundles/b_hk1/deliver', { v, body: { shelterId: 's_kashmere' } })).status, 200);
});

test('CORS allows the Authorization header', async () => {
  const r = await call('OPTIONS', '/needs');
  assert.match(r.headers['access-control-allow-headers'], /authorization/);
});

test('template.yaml puts the JWT authorizer on exactly the protected routes', () => {
  const tpl = fs.readFileSync(new URL('../template.yaml', import.meta.url), 'utf8');
  const routes = [...tpl.matchAll(/Path: (\S+)\n\s+Method: (\w+)\n\s+Auth:\n\s+Authorizer: CoordinatorJwt/g)].map((m) => [m[2], m[1]]);
  assert.deepEqual(routes.sort(), [...PROTECTED_ROUTES].sort());
  assert.match(tpl, /AllowHeaders: \[authorization,/);
});
