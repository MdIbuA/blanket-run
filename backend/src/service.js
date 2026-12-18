import { randomUUID } from 'node:crypto';
import { GetCommand, PutCommand, QueryCommand, UpdateCommand, BatchWriteCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE } from './db.js';
import { badRequest, conflict, notFound, isConditionFailure } from './errors.js';
import {
  ITEM_TYPES, STATUS, LEASE_MS,
  deriveNeeds, effectiveStatus, rankBundlesForNeed, runWarnings, haversineKm,
} from './domain.js';

// Single-table layout: pk = entity type, sk = id.
//   BUNDLE / <id>   a bag of one item type sitting at a collection point
//   POINT  / <id>   collection point (where donations are dropped off)
//   SHELTER/ <id>   night shelter
//   NEED   / <id>   "shelter X needs N of item type Y"
//   EVENT  / <ts>#<rand>  activity feed, expires after 24h via TTL
const PK = { BUNDLE: 'BUNDLE', POINT: 'POINT', SHELTER: 'SHELTER', NEED: 'NEED', EVENT: 'EVENT' };

const shortId = (prefix) => `${prefix}_${randomUUID().slice(0, 8)}`;

async function listAll(pk, { consistent = true } = {}) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const res = await ddb.send(new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ConsistentRead: consistent,
      ExclusiveStartKey,
    }));
    items.push(...res.Items);
    ExclusiveStartKey = res.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function getItem(pk, id) {
  const res = await ddb.send(new GetCommand({ TableName: TABLE, Key: { pk, sk: id }, ConsistentRead: true }));
  return res.Item;
}

async function recentEvents(limit = 40) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE,
    KeyConditionExpression: 'pk = :pk',
    ExpressionAttributeValues: { ':pk': PK.EVENT },
    ScanIndexForward: false,
    Limit: limit,
  }));
  return res.Items;
}

export async function logEvent(type, message, extra = {}, now = Date.now()) {
  // The feed is best-effort: it must never fail the user's action.
  try {
    await ddb.send(new PutCommand({
      TableName: TABLE,
      Item: {
        pk: PK.EVENT,
        sk: `${String(now).padStart(15, '0')}#${randomUUID().slice(0, 6)}`,
        type, message, at: now, ...extra,
        expiresAt: Math.floor(now / 1000) + 24 * 3600,
      },
    }));
  } catch (e) {
    console.warn('event log failed', e.name);
  }
}

// Fields that only the server needs (idempotency key, keys).
function publicBundle(b, now) {
  const { pk, sk, claimId, ...rest } = b;
  return { ...rest, status: effectiveStatus(b, now) };
}
const strip = ({ pk, sk, ...rest }) => rest;

// ---------------------------------------------------------------- reads

export async function getState(volunteer, now = Date.now()) {
  const [bundles, points, shelters, needs, events] = await Promise.all([
    listAll(PK.BUNDLE), listAll(PK.POINT), listAll(PK.SHELTER), listAll(PK.NEED), recentEvents(),
  ]);
  const derived = deriveNeeds(needs.map(strip), bundles, now);
  const mine = bundles.filter((b) => volunteer && b.claimedBy === volunteer.id
    && (b.status === STATUS.PICKED_UP || (b.status === STATUS.CLAIMED && b.leaseUntil >= now)));

  const live = bundles.filter((b) => b.status !== STATUS.DELIVERED);
  const delivered = bundles.filter((b) => b.status === STATUS.DELIVERED);
  const stats = {
    itemsInStock: live.filter((b) => effectiveStatus(b, now) === STATUS.AVAILABLE).reduce((s, b) => s + b.qty, 0),
    itemsEnRoute: live.filter((b) => effectiveStatus(b, now) !== STATUS.AVAILABLE).reduce((s, b) => s + b.qty, 0),
    itemsDelivered: bundles.filter((b) => b.status === STATUS.DELIVERED).reduce((s, b) => s + b.qty, 0),
    openNeeds: derived.filter((n) => n.status === 'OPEN').length,
    itemsStillNeeded: derived.reduce((s, n) => s + n.open, 0),
  };

  return {
    serverTime: now,
    itemTypes: ITEM_TYPES,
    points: points.map(strip),
    shelters: shelters.map(strip),
    needs: derived,
    bundles: live.map((b) => publicBundle(b, now)),
    myRuns: mine.map((b) => publicBundle(b, now)),
    warnings: runWarnings(mine, derived, shelters.map(strip), bundles, now),
    events: events.map(strip),
    stats,
    // Additive fields (v2): real delivery history for "My runs" and the
    // Impact view. Derived from DELIVERED bundles; nothing is stored twice.
    myHistory: delivered
      .filter((b) => volunteer && b.claimedBy === volunteer.id)
      .sort((a, b) => (b.deliveredAt ?? 0) - (a.deliveredAt ?? 0))
      .slice(0, 20)
      .map((b) => publicBundle(b, now)),
    contributors: contributorsFrom(delivered),
  };
}

function contributorsFrom(delivered) {
  const by = new Map();
  for (const b of delivered) {
    const key = b.claimedBy || b.claimedByName;
    if (!key) continue;
    const c = by.get(key) || { name: b.claimedByName, deliveries: 0, items: 0, shelters: new Set(), lastAt: 0 };
    c.deliveries += 1;
    c.items += b.qty;
    if (b.shelterId) c.shelters.add(b.shelterId);
    c.lastAt = Math.max(c.lastAt, b.deliveredAt ?? 0);
    by.set(key, c);
  }
  return [...by.entries()]
    .map(([id, c]) => ({ id, name: c.name, deliveries: c.deliveries, items: c.items, shelters: c.shelters.size, lastAt: c.lastAt }))
    .sort((a, b) => b.items - a.items || b.lastAt - a.lastAt);
}

export async function matchesForNeed(needId, now = Date.now()) {
  const need = await getItem(PK.NEED, needId);
  if (!need) throw notFound('Need not found');
  const [bundles, points, shelter] = await Promise.all([
    listAll(PK.BUNDLE), listAll(PK.POINT), getItem(PK.SHELTER, need.shelterId),
  ]);
  const [derived] = deriveNeeds([strip(need)], bundles, now);
  return {
    need: derived,
    matches: rankBundlesForNeed(derived, shelter, bundles, points, now).map((m) => ({
      ...m, bundle: publicBundle(m.bundle, now), point: m.point && strip(m.point),
    })),
  };
}

// ---------------------------------------------------------------- writes

export async function createBundle({ pointId, itemType, qty, note }, volunteer, now = Date.now()) {
  if (!ITEM_TYPES[itemType]) throw badRequest(`itemType must be one of ${Object.keys(ITEM_TYPES).join(', ')}`);
  const n = Number(qty);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw badRequest('qty must be a whole number from 1 to 500');
  const point = await getItem(PK.POINT, pointId);
  if (!point) throw badRequest('Unknown collection point');
  const id = shortId('b');
  const item = {
    pk: PK.BUNDLE, sk: id, id, pointId, itemType, qty: n,
    note: typeof note === 'string' ? note.slice(0, 120) : undefined,
    status: STATUS.AVAILABLE, version: 1, createdAt: now,
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item, ConditionExpression: 'attribute_not_exists(pk)' }));
  await logEvent('DONATION', `${n} ${ITEM_TYPES[itemType].toLowerCase()} logged at ${point.name}`, { bundleId: id, by: volunteer?.name }, now);
  return publicBundle(item, now);
}

/**
 * The contended operation. Many volunteers can tap "Claim" on the same bundle
 * at the same moment; exactly one must win. DynamoDB evaluates the condition
 * and applies the update atomically on the single item, so there is no
 * read-then-write window to lose a race in.
 *
 * The write succeeds when the bundle is:
 *   - AVAILABLE, or
 *   - CLAIMED but the lease ran out (the claimer never turned up), or
 *   - already claimed by this same volunteer with this same claimId
 *     (a retry after a dropped response: idempotent, not a double claim).
 */
export async function claimBundle(bundleId, { needId, claimId }, volunteer, now = Date.now()) {
  if (!volunteer) throw badRequest('Set your volunteer name first');
  if (!claimId || typeof claimId !== 'string' || claimId.length > 64) throw badRequest('claimId is required');

  let need;
  if (needId) {
    need = await getItem(PK.NEED, needId);
    if (!need) throw badRequest('Unknown need');
  }

  let old;
  try {
    const res = await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { pk: PK.BUNDLE, sk: bundleId },
      ConditionExpression:
        'attribute_exists(pk) AND (#s = :avail OR (#s = :claimed AND leaseUntil < :now) OR (#s = :claimed AND claimedBy = :me AND claimId = :cid))'
        + (need ? ' AND itemType = :type' : ''),
      UpdateExpression:
        'SET #s = :claimed, claimedBy = :me, claimedByName = :name, claimId = :cid, leaseUntil = :lease, claimedAt = :now, needId = :need, shelterId = :shelter, version = version + :one',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':avail': STATUS.AVAILABLE, ':claimed': STATUS.CLAIMED, ':now': now, ':me': volunteer.id,
        ':name': volunteer.name, ':cid': claimId, ':lease': now + LEASE_MS, ':one': 1,
        ':need': need?.id ?? null, ':shelter': need?.shelterId ?? null,
        ...(need ? { ':type': need.itemType } : {}),
      },
      ReturnValues: 'ALL_OLD',
    }));
    old = res.Attributes;
  } catch (e) {
    if (!isConditionFailure(e)) throw e;
    return explainClaimFailure(bundleId, need, volunteer, now);
  }

  const replay = old.claimId === claimId && old.claimedBy === volunteer.id;
  const bundle = await getItem(PK.BUNDLE, bundleId);
  if (!replay) {
    const stolen = old.status === STATUS.CLAIMED ? ` (${old.claimedByName}'s claim had expired)` : '';
    await logEvent('CLAIM', `${volunteer.name} claimed ${bundle.qty} ${ITEM_TYPES[bundle.itemType].toLowerCase()}${stolen}`, { bundleId, by: volunteer.name }, now);
  }
  return { bundle: publicBundle(bundle, now), replay };
}

async function explainClaimFailure(bundleId, need, volunteer, now) {
  const current = await getItem(PK.BUNDLE, bundleId);
  if (!current) throw notFound('That bundle does not exist');
  if (need && current.itemType !== need.itemType) throw badRequest('That bundle is a different item type from the need');

  // Suggest the next best bundle so the volunteer is not left at a dead end.
  const [bundles, points, shelters] = await Promise.all([listAll(PK.BUNDLE), listAll(PK.POINT), listAll(PK.SHELTER)]);
  let alternatives;
  if (need) {
    const [derived] = deriveNeeds([strip(need)], bundles, now);
    const shelter = shelters.find((s) => s.id === need.shelterId);
    alternatives = rankBundlesForNeed(derived, shelter, bundles, points, now, 3);
  } else {
    const from = points.find((p) => p.id === current.pointId);
    alternatives = bundles
      .filter((b) => b.itemType === current.itemType && b.id !== current.id && effectiveStatus(b, now) === STATUS.AVAILABLE)
      .map((b) => {
        const p = points.find((x) => x.id === b.pointId);
        return { bundle: b, point: p, km: from && p ? +haversineKm(from, p).toFixed(1) : null };
      })
      .sort((a, b) => (a.km ?? 99) - (b.km ?? 99))
      .slice(0, 3);
  }

  const who = current.claimedBy === volunteer.id ? 'you (from another device)' : current.claimedByName;
  await logEvent('CONFLICT', `${volunteer.name} tried to claim a bundle ${who} already has`, { bundleId, by: volunteer.name }, now);
  throw conflict(
    current.status === STATUS.DELIVERED ? 'ALREADY_DELIVERED' : 'ALREADY_CLAIMED',
    current.status === STATUS.DELIVERED ? 'That bundle has already been delivered' : `${who} claimed this bundle a moment ago`,
    {
      bundle: publicBundle(current, now),
      alternatives: alternatives.map((a) => ({ ...a, bundle: publicBundle(a.bundle, now), point: a.point && strip(a.point) })),
    },
  );
}

/** Generic guarded transition: only the claimer may move their bundle along. */
async function transition(bundleId, volunteer, { from, set, values = {}, remove = [] }, now) {
  if (!volunteer) throw badRequest('Set your volunteer name first');
  const names = { '#s': 'status' };
  const ph = (k) => `:set_${k.replace(/\W/g, '')}`;
  const sets = Object.keys(set).map((k) => `${k} = ${ph(k)}`);
  const vals = { ':me': volunteer.id, ':from': from, ':one': 1, ...values };
  for (const [k, v] of Object.entries(set)) vals[ph(k)] = v;
  try {
    const res = await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { pk: PK.BUNDLE, sk: bundleId },
      ConditionExpression: 'attribute_exists(pk) AND #s = :from AND claimedBy = :me',
      UpdateExpression: `SET ${sets.join(', ')}, version = version + :one` + (remove.length ? ` REMOVE ${remove.join(', ')}` : ''),
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: vals,
      ReturnValues: 'ALL_NEW',
    }));
    return res.Attributes;
  } catch (e) {
    if (!isConditionFailure(e)) throw e;
    const current = await getItem(PK.BUNDLE, bundleId);
    if (!current) throw notFound('That bundle does not exist');
    if (current.claimedBy !== volunteer.id) {
      throw conflict('NOT_YOUR_CLAIM', 'Your claim on this bundle has lapsed and someone else picked it up', { bundle: publicBundle(current, now) });
    }
    throw conflict('WRONG_STATE', `This bundle is ${current.status.toLowerCase().replace('_', ' ')}`, { bundle: publicBundle(current, now) });
  }
}

export async function releaseBundle(bundleId, volunteer, now = Date.now()) {
  const b = await transition(bundleId, volunteer, {
    from: STATUS.CLAIMED,
    set: { '#s': STATUS.AVAILABLE },
    remove: ['claimedBy', 'claimedByName', 'claimId', 'leaseUntil', 'needId', 'shelterId'],
  }, now);
  await logEvent('RELEASE', `${volunteer.name} put ${b.qty} ${ITEM_TYPES[b.itemType].toLowerCase()} back in the pool`, { bundleId }, now);
  return publicBundle(b, now);
}

export async function pickupBundle(bundleId, volunteer, now = Date.now()) {
  // A claim whose lease expired can still be picked up as long as nobody
  // else re-claimed it: claimedBy is still us, so the condition holds.
  const b = await transition(bundleId, volunteer, {
    from: STATUS.CLAIMED,
    set: { '#s': STATUS.PICKED_UP, pickedUpAt: now },
    remove: ['leaseUntil'],
  }, now);
  await logEvent('PICKUP', `${volunteer.name} picked up ${b.qty} ${ITEM_TYPES[b.itemType].toLowerCase()}`, { bundleId }, now);
  return publicBundle(b, now);
}

/**
 * Deliver to the planned shelter or to a different one (a reroute). The
 * delivery is recorded only on the bundle; the need's "fulfilled" number is
 * derived from delivered bundles, so this is still one atomic write.
 */
export async function deliverBundle(bundleId, { shelterId }, volunteer, now = Date.now()) {
  const current = await getItem(PK.BUNDLE, bundleId);
  if (!current) throw notFound('That bundle does not exist');
  const targetShelterId = shelterId || current.shelterId;
  if (!targetShelterId) throw badRequest('Choose the shelter you delivered to');
  const shelter = await getItem(PK.SHELTER, targetShelterId);
  if (!shelter) throw badRequest('Unknown shelter');

  let needId = current.shelterId === targetShelterId ? current.needId : null;
  if (!needId) {
    // Rerouted: count it against that shelter's open need for this item type, if any.
    const [needs, bundles] = await Promise.all([listAll(PK.NEED), listAll(PK.BUNDLE)]);
    const candidates = deriveNeeds(needs.filter((n) => n.shelterId === targetShelterId && n.itemType === current.itemType).map(strip), bundles, now)
      .sort((a, b) => b.open - a.open);
    needId = candidates[0]?.id ?? null;
  }

  const b = await transition(bundleId, volunteer, {
    from: STATUS.PICKED_UP,
    set: { '#s': STATUS.DELIVERED, deliveredAt: now, shelterId: targetShelterId, needId },
  }, now);
  await logEvent('DELIVERED', `${volunteer.name} delivered ${b.qty} ${ITEM_TYPES[b.itemType].toLowerCase()} to ${shelter.name}`, { bundleId }, now);
  return publicBundle(b, now);
}

export async function createNeed({ shelterId, itemType, requested, urgency = 'normal' }, volunteer, now = Date.now()) {
  if (!ITEM_TYPES[itemType]) throw badRequest('Unknown item type');
  const n = Number(requested);
  if (!Number.isInteger(n) || n < 1 || n > 2000) throw badRequest('requested must be a whole number from 1 to 2000');
  if (!['critical', 'high', 'normal'].includes(urgency)) throw badRequest('urgency must be critical, high or normal');
  const shelter = await getItem(PK.SHELTER, shelterId);
  if (!shelter) throw badRequest('Unknown shelter');
  const id = shortId('n');
  const item = { pk: PK.NEED, sk: id, id, shelterId, itemType, requested: n, urgency, version: 1, createdAt: now, updatedAt: now };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  await logEvent('NEED', `${shelter.name} asked for ${n} ${ITEM_TYPES[itemType].toLowerCase()}`, { needId: id, by: volunteer?.name }, now);
  return strip(item);
}

/**
 * Shelter coordinators change a need while volunteers are on the road.
 * Optimistic locking on `version` stops two coordinators silently
 * overwriting each other (e.g. one on the phone, one at the desk).
 */
export async function updateNeed(needId, { requested, urgency, expectedVersion }, volunteer, now = Date.now()) {
  const n = Number(requested);
  if (!Number.isInteger(n) || n < 0 || n > 2000) throw badRequest('requested must be a whole number from 0 to 2000');
  if (urgency && !['critical', 'high', 'normal'].includes(urgency)) throw badRequest('Bad urgency');
  if (!Number.isInteger(expectedVersion)) throw badRequest('expectedVersion is required');
  let res;
  try {
    res = await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { pk: PK.NEED, sk: needId },
      ConditionExpression: 'attribute_exists(pk) AND version = :v',
      UpdateExpression: 'SET requested = :r, updatedAt = :now, version = version + :one' + (urgency ? ', urgency = :u' : ''),
      ExpressionAttributeValues: { ':v': expectedVersion, ':r': n, ':now': now, ':one': 1, ...(urgency ? { ':u': urgency } : {}) },
      ReturnValues: 'ALL_NEW',
    }));
  } catch (e) {
    if (!isConditionFailure(e)) throw e;
    const current = await getItem(PK.NEED, needId);
    if (!current) throw notFound('Need not found');
    throw conflict('STALE_NEED', 'Someone else updated this need first. Here is the latest.', { need: strip(current) });
  }
  const need = res.Attributes;
  const shelter = await getItem(PK.SHELTER, need.shelterId);
  await logEvent('NEED_CHANGED', `${shelter?.name ?? 'A shelter'} now needs ${n} ${ITEM_TYPES[need.itemType].toLowerCase()}`, { needId, by: volunteer?.name }, now);
  return strip(need);
}

// ---------------------------------------------------------------- seed

export async function writeAll(items) {
  for (let i = 0; i < items.length; i += 25) {
    let RequestItems = { [TABLE]: items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } })) };
    for (let attempt = 0; RequestItems && Object.keys(RequestItems).length && attempt < 6; attempt++) {
      const res = await ddb.send(new BatchWriteCommand({ RequestItems }));
      RequestItems = res.UnprocessedItems;
      if (RequestItems && Object.keys(RequestItems).length) await new Promise((r) => setTimeout(r, 50 * 2 ** attempt));
    }
  }
}

export async function deleteAll() {
  const keys = [];
  for (const pk of Object.values(PK)) for (const it of await listAll(pk)) keys.push({ pk: it.pk, sk: it.sk });
  for (let i = 0; i < keys.length; i += 25) {
    await ddb.send(new BatchWriteCommand({
      RequestItems: { [TABLE]: keys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })) },
    }));
  }
}

export { PK };
