// Abuse throttling for writes, enforced in DynamoDB so it holds across every
// Lambda instance. One counter item per (scope, key, minute), incremented
// atomically with a ceiling in the condition; TTL removes old windows.
//
// API Gateway's route throttles are a global safety valve (they limit the
// whole route, not one abuser). These counters limit one volunteer id and one
// source IP. A volunteer id is self-asserted, so the IP limit is what bounds an
// attacker who rotates ids.
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE } from './db.js';
import { HttpError, isConditionFailure } from './errors.js';

export const RATE_PK = 'RATE';
const WINDOW_MS = 60_000;

export function limits() {
  return {
    volunteer: Number(process.env.RATE_VOLUNTEER_PER_MIN || 30),
    ip: Number(process.env.RATE_IP_PER_MIN || 120),
  };
}

async function hit(scope, key, limit, now) {
  const window = Math.floor(now / WINDOW_MS);
  try {
    await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { pk: RATE_PK, sk: `${scope}#${key}#${window}` },
      UpdateExpression: 'ADD n :one SET expiresAt = if_not_exists(expiresAt, :exp)',
      ConditionExpression: 'attribute_not_exists(n) OR n < :limit',
      ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':exp': Math.floor(now / 1000) + 180 },
    }));
  } catch (e) {
    if (!isConditionFailure(e)) throw e;
    const retryAfter = Math.max(1, Math.ceil(((window + 1) * WINDOW_MS - now) / 1000));
    throw new HttpError(429, 'RATE_LIMITED', 'Too many requests. Wait a moment and try again.', { retryAfter, scope });
  }
}

/** Throws 429 when this volunteer or this IP has exceeded its per-minute write budget. */
export async function checkWriteRate({ volunteerId, ip }, now = Date.now()) {
  const l = limits();
  const jobs = [];
  if (volunteerId && l.volunteer > 0) jobs.push(hit('v', volunteerId, l.volunteer, now));
  if (ip && l.ip > 0) jobs.push(hit('ip', ip, l.ip, now));
  const results = await Promise.allSettled(jobs);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}
