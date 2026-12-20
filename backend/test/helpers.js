// Shared test setup. Import this before anything from ../src: it decides the
// DynamoDB endpoint and table before db.js reads them.
//
// Uses DDB_ENDPOINT if set (one DynamoDB Local for every test file, as CI
// does); otherwise starts a private in-memory DynamoDB Local on a free port.
// Each test file gets its own table, so files can run in parallel.
import net from 'node:net';
import { before, after, beforeEach } from 'node:test';

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

const external = Boolean(process.env.DDB_ENDPOINT);
const port = external ? null : await freePort();
if (!external) process.env.DDB_ENDPOINT = `http://127.0.0.1:${port}`;
process.env.TABLE_NAME = `BlanketRunTest_${process.pid}`;
// Generous defaults so functional tests never trip throttling; the
// throttling test lowers these at runtime.
process.env.RATE_VOLUNTEER_PER_MIN = '100000';
process.env.RATE_IP_PER_MIN = '100000';

const { startDynamoDbLocal } = await import('../src/dynamodb-local.js');
const { createTable } = await import('../src/local.js');
export const svc = await import('../src/service.js');
const { seedData } = await import('../src/seed.js');
export const { handler } = await import('../src/handler.js');

/** Registers before/after hooks: database up, table created, fresh seed before each test. */
export function useDatabase() {
  let db;
  before(async () => {
    if (!external) db = await startDynamoDbLocal(port);
    await createTable();
  });
  after(async () => { await db?.stop(); });
  beforeEach(async () => { await svc.deleteAll(); await svc.writeAll(seedData()); });
}

export const vol = (n) => ({ id: `vol-${n}`, name: `Volunteer ${n}` });

/** Verified-claims objects as API Gateway's JWT authorizer would pass them. */
export const coord = {
  admin: { sub: 'u-admin', name: 'Admin', token_use: 'id', 'cognito:groups': '[admins]' },
  shelterSK: { sub: 'u-sk', name: 'Sarai Kale Khan desk', token_use: 'id', 'cognito:groups': '[shelter-coordinators]', 'custom:shelter_ids': 's_saraikalekhan' },
  shelterOther: { sub: 'u-other', name: 'Other shelter desk', token_use: 'id', 'cognito:groups': '[shelter-coordinators]', 'custom:shelter_ids': 's_nowhere' },
  donationRohini: { sub: 'u-rohini', name: 'Rohini drop-off', token_use: 'id', 'cognito:groups': '[donation-coordinators]', 'custom:point_ids': 'p_rohini' },
};

export async function call(method, path, { body, v, as, ip } = {}) {
  const res = await handler({
    rawPath: path,
    requestContext: {
      http: { method, ...(ip ? { sourceIp: ip } : {}) },
      ...(as ? { authorizer: { jwt: { claims: as } } } : {}),
    },
    headers: v ? { 'x-volunteer-id': v.id, 'x-volunteer-name': v.name } : {},
    body: body && JSON.stringify(body),
  });
  return { status: res.statusCode, headers: res.headers, body: JSON.parse(res.body || '{}') };
}
