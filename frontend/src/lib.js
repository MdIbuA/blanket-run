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

export function timeAgo(ms, now) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

export const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
