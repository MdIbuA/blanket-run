const BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const KEY = 'blanketrun.volunteer';

export function getVolunteer() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || null;
  } catch {
    return null;
  }
}

export function saveVolunteer(name) {
  const existing = getVolunteer();
  const v = { id: existing?.id || `v-${crypto.randomUUID().slice(0, 12)}`, name: name.trim().slice(0, 30) };
  localStorage.setItem(KEY, JSON.stringify(v));
  return v;
}

export class ApiError extends Error {
  constructor(status, error) {
    super(error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = error?.code;
    this.details = error || {};
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch with retries on network failure only. Safe because every write the
 * UI retries is idempotent: claims carry a claimId the server deduplicates,
 * and transitions are guarded by the bundle's current state.
 */
export async function api(method, path, body, { as, retries = 2 } = {}) {
  const v = as || getVolunteer();
  const headers = { 'content-type': 'application/json' };
  if (v) {
    headers['x-volunteer-id'] = v.id;
    headers['x-volunteer-name'] = encodeURIComponent(v.name);
  }
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch {
      if (attempt >= retries) throw new ApiError(0, { code: 'NETWORK', message: 'No connection. Check your signal and try again.' });
      await sleep(300 * 2 ** attempt);
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error);
    return data;
  }
}

export const newClaimId = () => crypto.randomUUID();
