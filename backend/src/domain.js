// Pure domain logic: no I/O, so it is easy to unit test and reason about.

export const ITEM_TYPES = {
  blanket: 'Blankets',
  jacket_adult: 'Adult jackets',
  jacket_kids: 'Kids jackets',
  sweater: 'Sweaters',
  thermal: 'Thermals',
  socks_caps: 'Socks & caps',
};

export const STATUS = {
  AVAILABLE: 'AVAILABLE',
  CLAIMED: 'CLAIMED',
  PICKED_UP: 'PICKED_UP',
  DELIVERED: 'DELIVERED',
};

export const LEASE_MS = 90 * 60 * 1000; // a claim holds a bundle for 90 minutes

export function haversineKm(a, b) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** The effective status a reader should see: an expired claim is available again. */
export function effectiveStatus(bundle, now) {
  if (bundle.status === STATUS.CLAIMED && bundle.leaseUntil < now) return STATUS.AVAILABLE;
  return bundle.status;
}

/** A bundle counts against a need while it is claimed (lease live) or in a volunteer's hands. */
export function isPledged(bundle, now) {
  const s = effectiveStatus(bundle, now);
  return s === STATUS.CLAIMED || s === STATUS.PICKED_UP;
}

/**
 * Derive each need's live numbers from the bundles. Bundles are the single
 * source of truth: we never store "pledged" or "fulfilled" counters on the
 * need, so they cannot drift when a claim expires, is released or a write
 * half-fails.
 */
export function deriveNeeds(needs, bundles, now) {
  return needs.map((n) => {
    let pledged = 0;
    let fulfilled = 0;
    for (const b of bundles) {
      if (b.needId !== n.id) continue;
      if (b.status === STATUS.DELIVERED) fulfilled += b.qty;
      else if (isPledged(b, now)) pledged += b.qty;
    }
    const open = Math.max(0, n.requested - fulfilled - pledged);
    return {
      ...n,
      pledged,
      fulfilled,
      open,
      surplus: Math.max(0, fulfilled + pledged - n.requested),
      status: fulfilled >= n.requested ? 'FULFILLED' : open === 0 ? 'COVERED' : 'OPEN',
    };
  });
}

const URGENCY_WEIGHT = { critical: 3, high: 2, normal: 1 };

/** Rank available bundles for a need: right item type, closest first, then the best size fit. */
export function rankBundlesForNeed(need, shelter, bundles, points, now, limit = 5) {
  const pointById = Object.fromEntries(points.map((p) => [p.id, p]));
  const open = Math.max(1, need.open ?? need.requested - need.fulfilled);
  return bundles
    .filter((b) => b.itemType === need.itemType && effectiveStatus(b, now) === STATUS.AVAILABLE)
    .map((b) => {
      const point = pointById[b.pointId];
      const km = point ? haversineKm(point, shelter) : 99;
      const fit = Math.min(b.qty, open) / Math.max(b.qty, open); // 1.0 = exact size match
      return { bundle: b, point, km: +km.toFixed(1), score: +(fit * 10 - km).toFixed(2) };
    })
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);
}

/**
 * Other shelters that still need this item type, closest to where the volunteer
 * is heading. Used when the planned shelter's need shrinks mid-route.
 */
export function rerouteOptions(bundle, fromShelter, derivedNeeds, shelters, limit = 3) {
  const shelterById = Object.fromEntries(shelters.map((s) => [s.id, s]));
  return derivedNeeds
    .filter((n) => n.itemType === bundle.itemType && n.open > 0 && n.shelterId !== fromShelter?.id)
    .map((n) => {
      const s = shelterById[n.shelterId];
      return {
        needId: n.id,
        shelterId: n.shelterId,
        shelterName: s?.name,
        open: n.open,
        urgency: n.urgency,
        km: fromShelter && s ? +haversineKm(fromShelter, s).toFixed(1) : null,
      };
    })
    .sort((a, b) => (URGENCY_WEIGHT[b.urgency] || 1) - (URGENCY_WEIGHT[a.urgency] || 1) || (a.km ?? 0) - (b.km ?? 0))
    .slice(0, limit);
}

/**
 * Warnings for a volunteer's active runs when their shelter can no longer use
 * everything they are bringing. Capacity is allocated first-come: bundles
 * already on the road keep priority, then earlier claims. So only the most
 * recent claims get rerouted, instead of every driver being told to turn
 * around and the shelter ending up short.
 */
export function runWarnings(myBundles, derivedNeeds, shelters, allBundles, now) {
  const needById = Object.fromEntries(derivedNeeds.map((n) => [n.id, n]));
  const shelterById = Object.fromEntries(shelters.map((s) => [s.id, s]));
  const priority = (b) => [b.status === STATUS.PICKED_UP ? 0 : 1, b.claimedAt ?? b.pickedUpAt ?? 0, b.id];
  const before = (a, b) => {
    const [x, y] = [priority(a), priority(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i];
    return false;
  };
  const out = [];
  for (const b of myBundles) {
    const need = needById[b.needId];
    if (!need) continue;
    const ahead = allBundles
      .filter((o) => o.id !== b.id && o.needId === need.id && isPledged(o, now) && before(o, b))
      .reduce((s, o) => s + o.qty, 0);
    const usable = Math.max(0, need.requested - need.fulfilled - ahead);
    if (usable >= b.qty) continue;
    const shelter = shelterById[need.shelterId];
    out.push({
      bundleId: b.id,
      needId: need.id,
      shelterName: shelter?.name,
      carrying: b.qty,
      usable,
      kind: usable === 0 ? 'NO_LONGER_NEEDED' : 'PARTLY_NEEDED',
      reroute: rerouteOptions(b, shelter, derivedNeeds, shelters),
    });
  }
  return out;
}
