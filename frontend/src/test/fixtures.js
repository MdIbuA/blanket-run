// Small, hand-written board state in the exact shape GET /state returns.
export function board(overrides = {}) {
  return {
    serverTime: 1_800_000_000_000,
    itemTypes: { blanket: 'Blankets', sweater: 'Sweaters' },
    points: [
      { id: 'p1', name: 'Library', area: 'Karol Bagh', hours: '9–9', lat: 28.65, lng: 77.19 },
      { id: 'p2', name: 'Hall', area: 'Hauz Khas', hours: '10–8', lat: 28.55, lng: 77.2 },
    ],
    shelters: [
      { id: 's1', name: 'Kashmere Gate', lat: 28.667, lng: 77.228, capacity: 120 },
      { id: 's2', name: 'Sarai Kale Khan', lat: 28.59, lng: 77.257, capacity: 80 },
    ],
    needs: [
      { id: 'n1', shelterId: 's1', itemType: 'blanket', requested: 60, fulfilled: 0, pledged: 20, open: 40, urgency: 'critical', version: 1 },
      { id: 'n2', shelterId: 's2', itemType: 'blanket', requested: 30, fulfilled: 30, pledged: 0, open: 0, urgency: 'normal', version: 1 },
      { id: 'n3', shelterId: 's2', itemType: 'sweater', requested: 50, fulfilled: 10, pledged: 0, open: 40, urgency: 'high', version: 1 },
    ],
    bundles: [
      { id: 'b1', pointId: 'p1', itemType: 'blanket', qty: 30, status: 'AVAILABLE' },
      { id: 'b2', pointId: 'p2', itemType: 'blanket', qty: 20, status: 'CLAIMED', claimedBy: 'v-other', claimedByName: 'Meera' },
      { id: 'b3', pointId: 'p2', itemType: 'sweater', qty: 15, status: 'AVAILABLE' },
    ],
    myRuns: [],
    myHistory: [],
    warnings: [],
    events: [],
    contributors: [],
    stats: { itemsStillNeeded: 80, openNeeds: 2, itemsEnRoute: 20, itemsDelivered: 40, itemsInStock: 45 },
    ...overrides,
  };
}

export const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
