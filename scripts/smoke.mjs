// Post-deploy smoke test against the live API: reads the board, then races
// 10 simultaneous claims on one bundle and checks exactly one wins.
// Usage: node scripts/smoke.mjs https://xxxx.execute-api.ap-south-1.amazonaws.com
const API = process.argv[2]?.replace(/\/$/, '');
if (!API) { console.error('usage: smoke.mjs <api-url>'); process.exit(2); }

const call = async (method, path, body, v) => {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(v ? { 'x-volunteer-id': v.id, 'x-volunteer-name': v.name } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

const state = await call('GET', '/state');
if (state.status !== 200) throw new Error(`/state returned ${state.status}`);
const s = state.body.stats;
console.log(`state ok: ${state.body.needs.length} needs, ${state.body.bundles.length} bundles, ${s.itemsStillNeeded} items still needed`);

const target = state.body.bundles.find((b) => b.status === 'AVAILABLE');
if (!target) throw new Error('no available bundle to race on');
const racers = Array.from({ length: 10 }, (_, i) => ({ id: `smoke-${Date.now()}-${i}`, name: `Smoke ${i + 1}` }));
const t0 = Date.now();
const results = await Promise.all(racers.map((v) => call('POST', `/bundles/${target.id}/claim`, { claimId: `${v.id}-c` }, v)));
const ms = Date.now() - t0;
const wins = results.filter((r) => r.status === 200).length;
const conflicts = results.filter((r) => r.status === 409).length;
console.log(`race: ${wins} winner, ${conflicts} conflicts, ${ms} ms for 10 concurrent claims`);

const winner = racers[results.findIndex((r) => r.status === 200)];
if (winner) await call('POST', `/bundles/${target.id}/release`, null, winner);
if (wins !== 1 || conflicts !== 9) throw new Error('race check failed');

// Coordinator routes must reject anonymous writes at the API Gateway authorizer.
const anon = await call('POST', '/needs', { shelterId: 'x', itemType: 'blanket', requested: 1 });
console.log(`auth: anonymous POST /needs -> ${anon.status}`);
if (anon.status !== 401) throw new Error('coordinator route accepted an anonymous request');
console.log('smoke test passed');
