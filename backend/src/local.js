// Local dev server: an in-memory DynamoDB-compatible engine (dynalite) plus a
// tiny HTTP adapter that turns requests into API Gateway v2 events and calls
// the exact same Lambda handler that runs in AWS.
//
//   npm run dev                 API on :3001 with demo data
//   STATIC_DIR=../frontend/dist npm run dev   also serves the built UI
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const DDB_PORT = Number(process.env.DDB_PORT || 4567);
const PORT = Number(process.env.PORT || 3001);
process.env.DDB_ENDPOINT ||= `http://127.0.0.1:${DDB_PORT}`;
process.env.TABLE_NAME ||= 'BlanketRun';
process.env.ADMIN_TOKEN ||= 'local-admin';

export async function startLocalDb(port = DDB_PORT) {
  const { default: dynalite } = await import('dynalite');
  const server = dynalite({ createTableMs: 0, updateTableMs: 0, deleteTableMs: 0 });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return server;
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

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

async function main() {
  await startLocalDb();
  await createTable();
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
    const out = await handler({
      rawPath: url.pathname,
      headers: req.headers,
      body: chunks.length ? Buffer.concat(chunks).toString() : undefined,
      requestContext: { http: { method: req.method } },
    });
    res.writeHead(out.statusCode, out.headers);
    res.end(out.body);
  }).listen(PORT, () => console.log(`Blanket Run API on http://localhost:${PORT}${staticDir ? ' (serving UI)' : ''}`));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
