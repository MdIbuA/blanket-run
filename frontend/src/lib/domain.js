// Client-side selectors over the server's /state snapshot. Everything here is
// derived from real server data; nothing is invented or estimated.

export const URGENCY = {
  critical: { label: 'Critical', weight: 3 },
  high: { label: 'High', weight: 2 },
  normal: { label: 'Normal', weight: 1 },
};

export function km(a, b) {
  if (!a || !b) return null;
  const R = 6371;
  const r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return +(2 * R * Math.asin(Math.sqrt(h))).toFixed(1);
}

export const byId = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]));

/** The most useful open need for a bundle picked from a collection point. */
export function bestNeedFor(bundle, state) {
  const shelters = byId(state.shelters);
  const point = state.points.find((p) => p.id === bundle.pointId);
  return state.needs
    .filter((n) => n.itemType === bundle.itemType && n.open > 0)
    .map((n) => ({ n, d: km(point, shelters[n.shelterId]) ?? 99 }))
    .sort((a, b) => URGENCY[b.n.urgency].weight - URGENCY[a.n.urgency].weight || a.d - b.d)[0]?.n;
}

/** Available stock of a need's item type, and the nearest point holding it. */
export function stockForNeed(need, state) {
  const shelter = state.shelters.find((s) => s.id === need.shelterId);
  const points = byId(state.points);
  let qty = 0;
  let bundles = 0;
  let nearest = null;
  for (const b of state.bundles) {
    if (b.itemType !== need.itemType || b.status !== 'AVAILABLE') continue;
    qty += b.qty;
    bundles += 1;
    const d = km(points[b.pointId], shelter);
    if (d != null && (nearest == null || d < nearest)) nearest = d;
  }
  return { qty, bundles, nearestKm: nearest };
}

/** Per item type: requested, delivered, en route, still open, and stock on hand. */
export function coverageByType(state) {
  const rows = Object.entries(state.itemTypes).map(([type, label]) => ({
    type, label, requested: 0, fulfilled: 0, pledged: 0, open: 0, stock: 0, needs: 0,
  }));
  const byType = Object.fromEntries(rows.map((r) => [r.type, r]));
  for (const n of state.needs) {
    const r = byType[n.itemType];
    if (!r) continue;
    r.requested += n.requested;
    r.fulfilled += Math.min(n.fulfilled, n.requested);
    r.pledged += Math.min(n.pledged, Math.max(0, n.requested - n.fulfilled));
    r.open += n.open;
    r.needs += 1;
  }
  for (const b of state.bundles) if (b.status === 'AVAILABLE' && byType[b.itemType]) byType[b.itemType].stock += b.qty;
  return rows
    .filter((r) => r.requested > 0 || r.stock > 0)
    .map((r) => ({ ...r, shortfall: Math.max(0, r.open - r.stock) }))
    .sort((a, b) => b.open - a.open);
}

export const SORTS = {
  priority: 'Priority',
  open: 'Most needed',
  stock: 'Nearest stock',
  shelter: 'Shelter A–Z',
};

/** Filter and sort needs for the board. */
export function selectNeeds(state, { query = '', urgency = 'all', itemType = 'all', hideCovered = true, sort = 'priority' } = {}) {
  const shelters = byId(state.shelters);
  const q = query.trim().toLowerCase();
  const rows = state.needs
    .filter((n) => n.status !== 'FULFILLED')
    .filter((n) => !hideCovered || n.open > 0)
    .filter((n) => urgency === 'all' || n.urgency === urgency)
    .filter((n) => itemType === 'all' || n.itemType === itemType)
    .map((n) => ({ need: n, shelter: shelters[n.shelterId], stock: stockForNeed(n, state) }))
    .filter(({ need, shelter }) => !q || `${shelter?.name} ${state.itemTypes[need.itemType]}`.toLowerCase().includes(q));

  const cmp = {
    priority: (a, b) => (b.need.open > 0) - (a.need.open > 0) || URGENCY[b.need.urgency].weight - URGENCY[a.need.urgency].weight || b.need.open - a.need.open,
    open: (a, b) => b.need.open - a.need.open,
    stock: (a, b) => (a.stock.nearestKm ?? Infinity) - (b.stock.nearestKm ?? Infinity),
    shelter: (a, b) => (a.shelter?.name || '').localeCompare(b.shelter?.name || ''),
  }[sort] || (() => 0);
  return rows.sort(cmp);
}

export function mapsUrl(place) {
  return place ? `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}` : null;
}
