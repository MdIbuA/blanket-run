// Starts AWS's official DynamoDB Local (a Java jar) for development and tests.
// dynalite, used before, does not implement TransactWriteItems, which the
// claim limit depends on. The jar is downloaded once into .dynamodb-local/
// and its SHA-256 checked against the checksum AWS publishes next to it.
//
//   DDB_LOCAL_DIR   where the jar lives (default backend/.dynamodb-local)
//   DDB_LOCAL_URL   mirror base (default the official us-west-2 bucket)
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(process.env.DDB_LOCAL_DIR || path.join(here, '..', '.dynamodb-local'));
const BASE = process.env.DDB_LOCAL_URL || 'https://s3.us-west-2.amazonaws.com/dynamodb-local';
const FILE = 'dynamodb_local_latest.tar.gz';

async function download() {
  fs.mkdirSync(DIR, { recursive: true });
  const [sumRes, tarRes] = await Promise.all([fetch(`${BASE}/${FILE}.sha256`), fetch(`${BASE}/${FILE}`)]);
  if (!sumRes.ok || !tarRes.ok) throw new Error(`DynamoDB Local download failed (${sumRes.status}/${tarRes.status})`);
  const expected = (await sumRes.text()).trim().split(/\s+/)[0].toLowerCase();
  const buf = Buffer.from(await tarRes.arrayBuffer());
  const actual = createHash('sha256').update(buf).digest('hex');
  if (!/^[0-9a-f]{64}$/.test(expected) || actual !== expected) {
    throw new Error(`DynamoDB Local checksum mismatch: expected ${expected}, got ${actual}`);
  }
  const tgz = path.join(DIR, FILE);
  fs.writeFileSync(tgz, buf);
  execFileSync('tar', ['-xzf', tgz, '-C', DIR]);
  fs.rmSync(tgz);
}

export async function ensureDynamoDbLocal() {
  if (!fs.existsSync(path.join(DIR, 'DynamoDBLocal.jar'))) await download();
  return DIR;
}

/** Starts an in-memory DynamoDB Local on `port`; resolves once it answers. Returns { stop }. */
export async function startDynamoDbLocal(port) {
  const dir = await ensureDynamoDbLocal();
  const child = spawn('java', [
    `-Djava.library.path=${path.join(dir, 'DynamoDBLocal_lib')}`, '-jar', path.join(dir, 'DynamoDBLocal.jar'),
    '-inMemory', '-port', String(port), '-disableTelemetry',
  ], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const exited = new Promise((_, reject) => child.on('exit', (code) => reject(new Error(`DynamoDB Local exited (${code}): ${stderr.slice(-500)}`))));
  const ready = (async () => {
    for (let i = 0; i < 150; i++) {
      try {
        // Any HTTP answer (400 for a bodiless POST) means the server is up.
        await fetch(`http://127.0.0.1:${port}`, { method: 'POST' });
        return;
      } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    throw new Error('DynamoDB Local did not start within 15s');
  })();
  await Promise.race([ready, exited]);
  child.removeAllListeners('exit');
  return { stop: () => new Promise((r) => { child.once('exit', r); child.kill(); }) };
}
