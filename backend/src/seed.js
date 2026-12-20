// Demo data for a cold week in Delhi. Places are real neighbourhoods; the
// organisations are illustrative.
export function seedData(now = Date.now()) {
  const points = [
    { id: 'p_hauzkhas', name: 'Hauz Khas Community Hall', area: 'South Delhi', lat: 28.5494, lng: 77.2001, hours: '9am–9pm' },
    { id: 'p_lajpat', name: 'Lajpat Nagar RWA Office', area: 'South East Delhi', lat: 28.5677, lng: 77.2433, hours: '10am–8pm' },
    { id: 'p_karolbagh', name: 'Karol Bagh Public Library', area: 'Central Delhi', lat: 28.6519, lng: 77.1909, hours: '9am–7pm' },
    { id: 'p_mayurvihar', name: 'Mayur Vihar Ph-1 Community Centre', area: 'East Delhi', lat: 28.6075, lng: 77.2949, hours: '8am–10pm' },
    { id: 'p_rohini', name: 'Rohini Sec-9 School Gate', area: 'North West Delhi', lat: 28.7150, lng: 77.1165, hours: '7am–1pm' },
  ];
  const shelters = [
    { id: 's_kashmere', name: 'Kashmere Gate Night Shelter', capacity: 120, lat: 28.6675, lng: 77.2280, contact: 'Desk open 6pm–8am' },
    { id: 's_nizamuddin', name: 'Nizamuddin Night Shelter', capacity: 80, lat: 28.5893, lng: 77.2507, contact: 'Desk open 7pm–7am' },
    { id: 's_saraikalekhan', name: 'Sarai Kale Khan Shelter', capacity: 150, lat: 28.5889, lng: 77.2580, contact: 'Desk open 24h' },
    { id: 's_pushta', name: 'Yamuna Pushta Family Shelter', capacity: 60, lat: 28.6560, lng: 77.2400, contact: 'Desk open 6pm–9am' },
    { id: 's_ringroad', name: 'Ring Road Attendants Shelter', capacity: 90, lat: 28.5672, lng: 77.2100, contact: 'Desk open 24h' },
  ];
  const needs = [
    { id: 'n_k_blanket', shelterId: 's_kashmere', itemType: 'blanket', requested: 60, urgency: 'critical' },
    { id: 'n_k_socks', shelterId: 's_kashmere', itemType: 'socks_caps', requested: 80, urgency: 'normal' },
    { id: 'n_n_jacket', shelterId: 's_nizamuddin', itemType: 'jacket_adult', requested: 30, urgency: 'high' },
    { id: 'n_s_blanket', shelterId: 's_saraikalekhan', itemType: 'blanket', requested: 45, urgency: 'high' },
    { id: 'n_s_thermal', shelterId: 's_saraikalekhan', itemType: 'thermal', requested: 40, urgency: 'normal' },
    { id: 'n_p_kids', shelterId: 's_pushta', itemType: 'jacket_kids', requested: 35, urgency: 'critical' },
    { id: 'n_p_blanket', shelterId: 's_pushta', itemType: 'blanket', requested: 25, urgency: 'normal' },
    { id: 'n_r_sweater', shelterId: 's_ringroad', itemType: 'sweater', requested: 40, urgency: 'high' },
  ];
  const helper = { claimedBy: 'seed-volunteer', claimedByName: 'Aarav' };
  const bundles = [
    { id: 'b_hk1', pointId: 'p_hauzkhas', itemType: 'blanket', qty: 20, note: 'Heavy wool, washed' },
    { id: 'b_hk2', pointId: 'p_hauzkhas', itemType: 'sweater', qty: 15 },
    { id: 'b_hk3', pointId: 'p_hauzkhas', itemType: 'jacket_adult', qty: 12, note: 'Mostly M and L' },
    { id: 'b_lj1', pointId: 'p_lajpat', itemType: 'blanket', qty: 25 },
    { id: 'b_lj2', pointId: 'p_lajpat', itemType: 'jacket_kids', qty: 18, note: 'Ages 4–10' },
    { id: 'b_lj3', pointId: 'p_lajpat', itemType: 'thermal', qty: 20 },
    { id: 'b_kb1', pointId: 'p_karolbagh', itemType: 'blanket', qty: 30, note: 'New, still packed' },
    { id: 'b_kb2', pointId: 'p_karolbagh', itemType: 'socks_caps', qty: 50 },
    { id: 'b_kb3', pointId: 'p_karolbagh', itemType: 'jacket_adult', qty: 10 },
    { id: 'b_mv1', pointId: 'p_mayurvihar', itemType: 'blanket', qty: 15 },
    { id: 'b_mv2', pointId: 'p_mayurvihar', itemType: 'jacket_kids', qty: 12 },
    { id: 'b_mv3', pointId: 'p_mayurvihar', itemType: 'sweater', qty: 20 },
    { id: 'b_rh1', pointId: 'p_rohini', itemType: 'blanket', qty: 18 },
    { id: 'b_rh2', pointId: 'p_rohini', itemType: 'thermal', qty: 14 },
    // Already moving or done, so the board looks like a live evening.
    { id: 'b_hk4', pointId: 'p_hauzkhas', itemType: 'blanket', qty: 20, status: 'PICKED_UP', ...helper, needId: 'n_k_blanket', shelterId: 's_kashmere', pickedUpAt: now - 20 * 60e3 },
    { id: 'b_lj4', pointId: 'p_lajpat', itemType: 'socks_caps', qty: 30, status: 'DELIVERED', ...helper, needId: 'n_k_socks', shelterId: 's_kashmere', deliveredAt: now - 3 * 3600e3 },
    { id: 'b_mv4', pointId: 'p_mayurvihar', itemType: 'jacket_kids', qty: 10, status: 'DELIVERED', ...helper, needId: 'n_p_kids', shelterId: 's_pushta', deliveredAt: now - 2 * 3600e3 },
    { id: 'b_kb4', pointId: 'p_karolbagh', itemType: 'sweater', qty: 10, status: 'CLAIMED', claimedBy: 'seed-volunteer-2', claimedByName: 'Meera', claimId: 'seed', leaseUntil: now + 50 * 60e3, needId: 'n_r_sweater', shelterId: 's_ringroad' },
  ];
  const events = [
    { type: 'DELIVERED', message: 'Aarav delivered 30 socks & caps to Kashmere Gate Night Shelter', at: now - 3 * 3600e3 },
    { type: 'DELIVERED', message: 'Aarav delivered 10 kids jackets to Yamuna Pushta Family Shelter', at: now - 2 * 3600e3 },
    { type: 'PICKUP', message: 'Aarav picked up 20 blankets', at: now - 20 * 60e3 },
    { type: 'CLAIM', message: 'Meera claimed 10 sweaters', at: now - 40 * 60e3 },
  ];

  return [
    ...points.map((p) => ({ pk: 'POINT', sk: p.id, ...p })),
    ...shelters.map((s) => ({ pk: 'SHELTER', sk: s.id, ...s })),
    ...needs.map((n) => ({ pk: 'NEED', sk: n.id, version: 1, createdAt: now, updatedAt: now, ...n })),
    ...bundles.map((b) => ({
      pk: 'BUNDLE', sk: b.id, status: 'AVAILABLE', version: 1, createdAt: now - 5 * 3600e3, ...b,
      ...(b.status === 'CLAIMED' || b.status === 'PICKED_UP' ? { slotIdx: 0 } : {}),
    })),
    // Claim slots (see service.js) for the runs that are in progress, so the
    // seeded volunteers' active-claim counts are right from the start.
    ...bundles.filter((b) => b.status === 'CLAIMED' || b.status === 'PICKED_UP').map((b, i) => ({
      pk: 'VSLOT', sk: `${b.claimedBy}#0`, idx: 0, volunteerId: b.claimedBy, bundleId: b.id, claimId: b.claimId,
      pickedUp: b.status === 'PICKED_UP', ...(b.leaseUntil ? { leaseUntil: b.leaseUntil } : {}), updatedAt: now - i,
    })),
    ...events.map((e, i) => ({ pk: 'EVENT', sk: `${String(e.at).padStart(15, '0')}#seed${i}`, expiresAt: Math.floor(now / 1000) + 86400, ...e })),
  ];
}
