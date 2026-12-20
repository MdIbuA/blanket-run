import { randomUUID } from 'node:crypto';
import {
  GetCommand, PutCommand, QueryCommand, UpdateCommand, BatchWriteCommand, TransactWriteCommand, DeleteCommand,
} from '@aws-sdk/lib-dynamodb';
import { ddb, TABLE } from './db.js';
import { HttpError, badRequest, conflict, notFound, isConditionFailure } from './errors.js';
import { assertCanLogAtPoint, assertCanManageShelter, requireCoordinator } from './auth.js';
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
//   VSLOT  / <volunteerId>#<0..2>  one of a volunteer's active-claim slots
//   RATE   / <scope>#<key>#<minute>  write throttling counters (ratelimit.js)
const PK = { BUNDLE: 'BUNDLE', POINT: 'POINT', SHELTER: 'SHELTER', NEED: 'NEED', EVENT: 'EVENT', SLOT: 'VSLOT' };

/** Most bundles one volunteer may hold at once (claimed or picked up). */
export const MAX_ACTIVE_CLAIMS = 3;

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
  const { pk, sk, claimId, slotIdx, ...rest } = b;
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
    limits: { maxActiveClaims: MAX_ACTIVE_CLAIMS },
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

export async function createBundle({ pointId, itemType, qty, note }, actor, now = Date.now()) {
  requireCoordinator(actor);
  if (!ITEM_TYPES[itemType]) throw badRequest(`itemType must be one of ${Object.keys(ITEM_TYPES).join(', ')}`);
  const n = Number(qty);
  if (!Number.isInteger(n) || n < 1 || n > 500) throw badRequest('qty must be a whole number from 1 to 500');
  if (typeof pointId !== 'string') throw badRequest('Unknown collection point');
  assertCanLogAtPoint(actor, pointId);
  const point = await getItem(PK.POINT, pointId);
  if (!point) throw badRequest('Unknown collection point');
  const id = shortId('b');
  const item = {
    pk: PK.BUNDLE, sk: id, id, pointId, itemType, qty: n,
    note: typeof note === 'string' ? note.slice(0, 120) : undefined,
    status: STATUS.AVAILABLE, version: 1, createdAt: now, createdBy: actor.sub,
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item, ConditionExpression: 'attribute_not_exists(pk)' }));
  await logEvent('DONATION', `${n} ${ITEM_TYPES[itemType].toLowerCase()} logged at ${point.name}`, { bundleId: id, by: actor.name }, now);
  return publicBundle(item, now);
}

// ------------------------------------------------- active-claim slots
//
// A volunteer may hold at most MAX_ACTIVE_CLAIMS bundles (claimed or picked
// up). Counting with a query and then writing would race: 25 parallel claims
// would all see "0 active" and all succeed. Instead each volunteer owns
// MAX_ACTIVE_CLAIMS slot items, and every claim writes the bundle AND one slot
// in a single TransactWriteItems. A slot is free when it does not exist, or it
// holds a claim whose lease ran out and was never picked up. Both conditions
// are checked by DynamoDB at commit time, so the limit holds under any
// concurrency, across devices and Lambda instances.
//
// Bundles claimed before slots existed have no slot: they do not count
// towards the limit, and they move through pickup/release/deliver as before.

const slotKey = (volunteerId, idx) => ({ pk: PK.SLOT, sk: `${volunteerId}#${idx}` });
const SLOT_FREE = 'attribute_not_exists(sk) OR bundleId = :b OR (pickedUp = :no AND leaseUntil < :now)';
const MAX_ATTEMPTS = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt) => sleep(Math.floor(Math.random() * (15 * 2 ** attempt)));

async function readSlots(volunteerId) {
  const res = await ddb.send(new QueryCommand({
    TableName: TABLE,
    KeyConditionExpression: 'pk = :pk AND begins_with(sk, :p)',
    ExpressionAttributeValues: { ':pk': PK.SLOT, ':p': `${volunteerId}#` },
    ConsistentRead: true,
  }));
  const byIdx = new Map(res.Items.map((s) => [s.idx, s]));
  return Array.from({ length: MAX_ACTIVE_CLAIMS }, (_, i) => byIdx.get(i) || null);
}

const slotIsFree = (s, now) => !s || (!s.pickedUp && s.leaseUntil < now);

/** The slot already holding this bundle, else a random free one, else -1. */
function chooseSlot(slots, bundleId, now) {
  const held = slots.findIndex((s) => s?.bundleId === bundleId);
  if (held >= 0) return held;
  const free = slots.flatMap((s, i) => (slotIsFree(s, now) ? [i] : []));
  return free.length ? free[Math.floor(Math.random() * free.length)] : -1;
}

function slotPut(volunteer, idx, bundleId, fields, now) {
  return {
    Put: {
      TableName: TABLE,
      Item: { ...slotKey(volunteer.id, idx), idx, volunteerId: volunteer.id, bundleId, updatedAt: now, ...fields },
      ConditionExpression: SLOT_FREE,
      ExpressionAttributeValues: { ':b': bundleId, ':no': false, ':now': now },
    },
  };
}

function claimLimit(slots, now) {
  const active = slots.filter((s) => !slotIsFree(s, now)).map((s) => s.bundleId);
  return conflict('CLAIM_LIMIT',
    `You already have ${MAX_ACTIVE_CLAIMS} active runs. Deliver or release one before claiming another.`,
    { limit: MAX_ACTIVE_CLAIMS, activeBundleIds: active });
}

/**
 * Slots should always match the bundles they point at, because both are
 * written in one transaction. They can drift only if bundles change outside
 * this code (a rollback to a pre-slot release, a manual edit). Before telling
 * a volunteer they are at the limit, drop any slot whose bundle they no
 * longer hold. Each delete is conditional on the slot being unchanged.
 * Returns true if anything was freed.
 */
async function repairSlots(volunteer, slots, now) {
  let freed = false;
  for (const [idx, slot] of slots.entries()) {
    if (slotIsFree(slot, now)) continue;
    const b = await getItem(PK.BUNDLE, slot.bundleId);
    const held = b && b.claimedBy === volunteer.id && (b.status === STATUS.PICKED_UP || b.status === STATUS.CLAIMED);
    if (held) continue;
    try {
      await ddb.send(new DeleteCommand({
        TableName: TABLE,
        Key: slotKey(volunteer.id, idx),
        ConditionExpression: 'bundleId = :b AND updatedAt = :u',
        ExpressionAttributeValues: { ':b': slot.bundleId, ':u': slot.updatedAt },
      }));
      console.warn(JSON.stringify({ msg: 'freed stale claim slot', volunteerId: volunteer.id, bundleId: slot.bundleId }));
      freed = true;
    } catch (e) {
      if (!isConditionFailure(e)) throw e;
    }
  }
  return freed;
}

const busy = () => new HttpError(503, 'BUSY', 'Lots of activity on your runs right now. Try again in a moment.');

/** Reasons a TransactWriteItems was cancelled, one per item, in order. */
function cancelReasons(e) {
  if (e?.name !== 'TransactionCanceledException') return null;
  if (Array.isArray(e.CancellationReasons)) return e.CancellationReasons.map((r) => r?.Code || 'None');
  // Some SDK/engine combinations only put the reasons in the message: "[None, ConditionalCheckFailed]".
  const m = /\[([^\]]*)\]/.exec(e.message || '');
  return m ? m[1].split(',').map((x) => x.trim()) : [];
}

/**
 * The contended operation. Many volunteers can tap "Claim" on the same bundle
 * at the same moment; exactly one must win. And one volunteer can fire many
 * claims at different bundles at once; at most MAX_ACTIVE_CLAIMS may win.
 *
 * One transaction writes the bundle and a claim slot. The bundle write
 * succeeds when the bundle is:
 *   - AVAILABLE, or
 *   - CLAIMED but the lease ran out (the claimer never turned up), or
 *   - already claimed by this same volunteer with this same claimId
 *     (a retry after a dropped response: idempotent, not a double claim).
 * A bundle condition failure is final (someone else has it). A slot failure
 * or a transaction conflict means a parallel claim by the same volunteer took
 * the slot first: re-read the slots and try again, a bounded number of times.
 */
export async function claimBundle(bundleId, { needId, claimId }, volunteer, now = Date.now()) {
  if (!volunteer) throw badRequest('Set your volunteer name first');
  if (!claimId || typeof claimId !== 'string' || claimId.length > 64) throw badRequest('claimId is required');

  let need;
  if (needId) {
    need = await getItem(PK.NEED, needId);
    if (!need) throw badRequest('Unknown need');
  }
  const before = await getItem(PK.BUNDLE, bundleId);
  if (!before) throw notFound('That bundle does not exist');
  const replay = before.status === STATUS.CLAIMED && before.claimedBy === volunteer.id && before.claimId === claimId;

  const lease = now + LEASE_MS;
  const bundleUpdate = {
    Update: {
      TableName: TABLE,
      Key: { pk: PK.BUNDLE, sk: bundleId },
      ConditionExpression:
        // The replay clause also pins the slot, so parallel retries of one
        // claim cannot each take a different slot for the same bundle.
        'attribute_exists(pk) AND (#s = :avail OR (#s = :claimed AND leaseUntil < :now) OR (#s = :claimed AND claimedBy = :me AND claimId = :cid AND slotIdx = :slot))'
        + (need ? ' AND itemType = :type' : ''),
      UpdateExpression:
        'SET #s = :claimed, claimedBy = :me, claimedByName = :name, claimId = :cid, leaseUntil = :lease, claimedAt = :now, needId = :need, shelterId = :shelter, slotIdx = :slot, version = version + :one',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':avail': STATUS.AVAILABLE, ':claimed': STATUS.CLAIMED, ':now': now, ':me': volunteer.id,
        ':name': volunteer.name, ':cid': claimId, ':lease': lease, ':one': 1,
        ':need': need?.id ?? null, ':shelter': need?.shelterId ?? null,
        ...(need ? { ':type': need.itemType } : {}),
      },
    },
  };

  let repaired = false;
  for (let attempt = 0; ; attempt++) {
    if (attempt >= MAX_ATTEMPTS) throw busy();
    const slots = await readSlots(volunteer.id);
    const idx = replay && Number.isInteger(before.slotIdx) ? before.slotIdx : chooseSlot(slots, bundleId, now);
    if (idx < 0) {
      if (!repaired) {
        repaired = true;
        if (await repairSlots(volunteer, slots, now)) continue;
      }
      throw claimLimit(slots, now);
    }
    bundleUpdate.Update.ExpressionAttributeValues[':slot'] = idx;
    try {
      await ddb.send(new TransactWriteCommand({
        TransactItems: [bundleUpdate, slotPut(volunteer, idx, bundleId, { claimId, leaseUntil: lease, pickedUp: false }, now)],
      }));
      break;
    } catch (e) {
      const reasons = cancelReasons(e);
      if (!reasons) throw e;
      if (reasons[0] === 'ConditionalCheckFailed') {
        // A parallel retry of this very claim may have committed first: that is success, not a conflict.
        const current = await getItem(PK.BUNDLE, bundleId);
        if (current?.status === STATUS.CLAIMED && current.claimedBy === volunteer.id && current.claimId === claimId) {
          return { bundle: publicBundle(current, now), replay: true };
        }
        return explainClaimFailure(bundleId, need, volunteer, now);
      }
      await backoff(attempt); // slot taken by a parallel claim, or a transaction conflict
    }
  }

  const bundle = await getItem(PK.BUNDLE, bundleId);
  if (!replay) {
    const stolen = before.status === STATUS.CLAIMED && before.claimedBy !== volunteer.id ? ` (${before.claimedByName}'s claim had expired)` : '';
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

async function explainTransitionFailure(bundleId, volunteer, now) {
  const current = await getItem(PK.BUNDLE, bundleId);
  if (!current) throw notFound('That bundle does not exist');
  if (current.claimedBy !== volunteer.id) {
    throw conflict('NOT_YOUR_CLAIM', 'Your claim on this bundle has lapsed and someone else picked it up', { bundle: publicBundle(current, now) });
  }
  throw conflict('WRONG_STATE', `This bundle is ${current.status.toLowerCase().replace('_', ' ')}`, { bundle: publicBundle(current, now) });
}

/**
 * Generic guarded transition: only the claimer may move their bundle along.
 * `slot` says what happens to the volunteer's claim slot in the same
 * transaction: 'hold' (pickup: the slot stays taken and stops expiring) or
 * 'free' (release / deliver: the slot is deleted).
 */
async function transition(bundleId, volunteer, { from, set, remove = [], slot }, now) {
  if (!volunteer) throw badRequest('Set your volunteer name first');
  const ph = (k) => `:set_${k.replace(/\W/g, '')}`;
  const vals = { ':me': volunteer.id, ':from': from, ':one': 1 };
  for (const [k, v] of Object.entries(set)) vals[ph(k)] = v;
  const bundleUpdate = (extraSet = {}) => {
    const all = { ...set, ...extraSet };
    const v = { ...vals };
    for (const [k, x] of Object.entries(all)) v[ph(k)] = x;
    return {
      TableName: TABLE,
      Key: { pk: PK.BUNDLE, sk: bundleId },
      ConditionExpression: 'attribute_exists(pk) AND #s = :from AND claimedBy = :me',
      UpdateExpression: `SET ${Object.keys(all).map((k) => `${k} = ${ph(k)}`).join(', ')}, version = version + :one`
        + (remove.length ? ` REMOVE ${remove.join(', ')}` : ''),
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: v,
    };
  };

  for (let attempt = 0; ; attempt++) {
    if (attempt >= MAX_ATTEMPTS) throw busy();
    const slots = await readSlots(volunteer.id);
    const held = slots.findIndex((s) => s?.bundleId === bundleId);
    let slotOps = [];
    let extraSet = {};
    if (slot === 'hold') {
      // Normally the claim's own slot. If the lease lapsed and that slot was
      // reused, picking up needs a free slot like a new claim would.
      const idx = held >= 0 ? held : chooseSlot(slots, bundleId, now);
      if (idx < 0) {
        const b = await getItem(PK.BUNDLE, bundleId);
        if (!b || b.status !== from || b.claimedBy !== volunteer.id) return explainTransitionFailure(bundleId, volunteer, now);
        throw claimLimit(slots, now);
      }
      const prev = slots[idx];
      slotOps = [slotPut(volunteer, idx, bundleId, { claimId: prev?.bundleId === bundleId ? prev.claimId : undefined, pickedUp: true }, now)];
      extraSet = { slotIdx: idx };
    } else if (slot === 'free') {
      slotOps = slots.flatMap((s, i) => (s?.bundleId === bundleId ? [{
        Delete: {
          TableName: TABLE,
          Key: slotKey(volunteer.id, i),
          ConditionExpression: 'bundleId = :b',
          ExpressionAttributeValues: { ':b': bundleId },
        },
      }] : []));
    }

    try {
      if (slotOps.length) {
        await ddb.send(new TransactWriteCommand({ TransactItems: [{ Update: bundleUpdate(extraSet) }, ...slotOps] }));
      } else {
        await ddb.send(new UpdateCommand(bundleUpdate())); // a pre-slot (legacy) claim
      }
      return getItem(PK.BUNDLE, bundleId);
    } catch (e) {
      if (isConditionFailure(e)) return explainTransitionFailure(bundleId, volunteer, now);
      const reasons = cancelReasons(e);
      if (!reasons) throw e;
      if (reasons[0] === 'ConditionalCheckFailed') return explainTransitionFailure(bundleId, volunteer, now);
      await backoff(attempt);
    }
  }
}

export async function releaseBundle(bundleId, volunteer, now = Date.now()) {
  const b = await transition(bundleId, volunteer, {
    from: STATUS.CLAIMED,
    set: { '#s': STATUS.AVAILABLE },
    remove: ['claimedBy', 'claimedByName', 'claimId', 'leaseUntil', 'needId', 'shelterId', 'slotIdx'],
    slot: 'free',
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
    slot: 'hold',
  }, now);
  await logEvent('PICKUP', `${volunteer.name} picked up ${b.qty} ${ITEM_TYPES[b.itemType].toLowerCase()}`, { bundleId }, now);
  return publicBundle(b, now);
}

/**
 * Deliver to the planned shelter or to a different one (a reroute). The
 * delivery is recorded only on the bundle; the need's "fulfilled" number is
 * derived from delivered bundles, so this is still one atomic write (plus
 * freeing the volunteer's claim slot in the same transaction).
 */
export async function deliverBundle(bundleId, { shelterId }, volunteer, now = Date.now()) {
  if (!volunteer) throw badRequest('Set your volunteer name first');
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
    slot: 'free',
  }, now);
  await logEvent('DELIVERED', `${volunteer.name} delivered ${b.qty} ${ITEM_TYPES[b.itemType].toLowerCase()} to ${shelter.name}`, { bundleId }, now);
  return publicBundle(b, now);
}

export async function createNeed({ shelterId, itemType, requested, urgency = 'normal' }, actor, now = Date.now()) {
  requireCoordinator(actor);
  if (!ITEM_TYPES[itemType]) throw badRequest('Unknown item type');
  const n = Number(requested);
  if (!Number.isInteger(n) || n < 1 || n > 2000) throw badRequest('requested must be a whole number from 1 to 2000');
  if (!['critical', 'high', 'normal'].includes(urgency)) throw badRequest('urgency must be critical, high or normal');
  if (typeof shelterId !== 'string') throw badRequest('Unknown shelter');
  assertCanManageShelter(actor, shelterId);
  const shelter = await getItem(PK.SHELTER, shelterId);
  if (!shelter) throw badRequest('Unknown shelter');
  const id = shortId('n');
  const item = { pk: PK.NEED, sk: id, id, shelterId, itemType, requested: n, urgency, version: 1, createdAt: now, updatedAt: now, updatedBy: actor.sub };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item, ConditionExpression: 'attribute_not_exists(pk)' }));
  await logEvent('NEED', `${shelter.name} asked for ${n} ${ITEM_TYPES[itemType].toLowerCase()}`, { needId: id, by: actor.name }, now);
  return strip(item);
}

/**
 * Shelter coordinators change a need while volunteers are on the road.
 * Optimistic locking on `version` stops two coordinators silently
 * overwriting each other (e.g. one on the phone, one at the desk).
 * Ownership is checked against the stored need, and pinned in the write's
 * condition so it cannot change between the check and the write.
 */
export async function updateNeed(needId, { requested, urgency, expectedVersion }, actor, now = Date.now()) {
  requireCoordinator(actor);
  const n = Number(requested);
  if (!Number.isInteger(n) || n < 0 || n > 2000) throw badRequest('requested must be a whole number from 0 to 2000');
  if (urgency && !['critical', 'high', 'normal'].includes(urgency)) throw badRequest('Bad urgency');
  if (!Number.isInteger(expectedVersion)) throw badRequest('expectedVersion is required');
  const existing = await getItem(PK.NEED, needId);
  if (!existing) throw notFound('Need not found');
  assertCanManageShelter(actor, existing.shelterId);
  let res;
  try {
    res = await ddb.send(new UpdateCommand({
      TableName: TABLE,
      Key: { pk: PK.NEED, sk: needId },
      ConditionExpression: 'attribute_exists(pk) AND version = :v AND shelterId = :sid',
      UpdateExpression: 'SET requested = :r, updatedAt = :now, updatedBy = :by, version = version + :one' + (urgency ? ', urgency = :u' : ''),
      ExpressionAttributeValues: {
        ':v': expectedVersion, ':sid': existing.shelterId, ':r': n, ':now': now, ':by': actor.sub, ':one': 1,
        ...(urgency ? { ':u': urgency } : {}),
      },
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
  await logEvent('NEED_CHANGED', `${shelter?.name ?? 'A shelter'} now needs ${n} ${ITEM_TYPES[need.itemType].toLowerCase()}`, { needId, by: actor.name }, now);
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
