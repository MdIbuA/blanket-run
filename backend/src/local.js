// Local dev server: an in-memory DynamoDB Local (AWS's official emulator,
// needs Java 17+) plus a tiny HTTP adapter that turns requests into API
// Gateway v2 events and calls the exact same Lambda handler that runs in AWS.
//
//   npm run dev                 API on :3001 with demo data
//   STATIC_DIR=../frontend/dist npm run dev   also serves the built UI
//   DDB_ENDPOINT=http://...     use an already running DynamoDB Local
//
// Coordinator sign-in, local only: API Gateway's JWT authorizer does not exist
// here, so a request header `Authorization: Dev <base64url JSON claims>` is
// turned into the verified-claims object the authorizer would produce. This
// translation lives only in this file; the Lambda never reads that header.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DDB_PORT = Number(process.env.DDB_PORT || 4567);
const PORT = Number(process.env.PORT || 3001);
const externalDb = Boolean(process.env.DDB_ENDPOINT);
process.env.DDB_ENDPOINT ||= `http://127.0.0.1:${DDB_PORT}`;
process.env.TABLE_NAME ||= 'BlanketRun';

export async function startLocalDb(port = DDB_PORT) {
  const { startDynamoDbLocal } = await import('./dynamodb-local.js');
  return startDynamoDbLocal(port);
}

/** Local stand-in for API Gateway's JWT authorizer. Never used in AWS. */
export function devClaims(authorization) {
  const m = /^Dev ([\w-]+=*)$/.exec(authorization || '');
  if (!m) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(m[1], 'base64url').toString());
    return claims && typeof claims === 'object' && claims.sub ? claims : undefined;
  } catch {
    return undefined;
  }
}

export async function createTable() {
  const { raw, TABLE } = await import('./db.js');
  const { CreateTableCommand } = await import('@aws-sdk/client-dynamodb');
  await raw.send(new CreateTableCommand({
    TableName: TABLE,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
  }));
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };

async function main() {
  if (!externalDb) await startLocalDb();
  await createTable().catch((e) => { if (e.name !== 'ResourceInUseException') throw e; });
  const { writeAll } = await import('./service.js');
  const { seedData } = await import('./seed.js');
  await writeAll(seedData());
  const { handler } = await import('./handler.js');
  const staticDir = process.env.STATIC_DIR && path.resolve(process.env.STATIC_DIR);

  http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (staticDir && !url.pathname.startsWith('/api')) {
      let file = path.join(staticDir, url.pathname === '/' ? 'index.html' : url.pathname);
      if (!file.startsWith(staticDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(staticDir, 'index.html');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
      return fs.createReadStream(file).pipe(res);
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const claims = devClaims(req.headers.authorization);
    const out = await handler({
      rawPath: url.pathname,
      headers: req.headers,
      body: chunks.length ? Buffer.concat(chunks).toString() : undefined,
      requestContext: {
        http: { method: req.method, sourceIp: req.socket.remoteAddress },
        ...(claims ? { authorizer: { jwt: { claims } } } : {}),
      },
    });
    res.writeHead(out.statusCode, out.headers);
    res.end(out.body);
  }).listen(PORT, () => console.log(`Blanket Run API on http://localhost:${PORT}${staticDir ? ' (serving UI)' : ''}`));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
