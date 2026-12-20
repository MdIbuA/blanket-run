import { authorizationHeader, sessionRejected } from './auth.js';

const BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const KEY = 'blanketrun.volunteer';

export function getVolunteer() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    return v && typeof v.id === 'string' && typeof v.name === 'string' ? v : null;
  } catch {
    return null;
  }
}

export const NAME_RULES = { min: 2, max: 30 };

/** Returns an error message, or null when the name is acceptable. */
export function validateName(raw) {
  const name = (raw ?? '').trim();
  if (name.length < NAME_RULES.min) return `Enter at least ${NAME_RULES.min} characters.`;
  if (name.length > NAME_RULES.max) return `Keep it under ${NAME_RULES.max} characters.`;
  if (!/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(name)) return 'Use letters, spaces, apostrophes or hyphens.';
  return null;
}

export function saveVolunteer(name) {
  const existing = getVolunteer();
  const v = { id: existing?.id || `v-${crypto.randomUUID().slice(0, 12)}`, name: name.trim().slice(0, NAME_RULES.max) };
  localStorage.setItem(KEY, JSON.stringify(v));
  return v;
}

export function clearVolunteer() {
  localStorage.removeItem(KEY);
}

export class ApiError extends Error {
  constructor(status, error) {
    super(error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = error?.code || (status === 0 ? 'NETWORK' : 'HTTP_' + status);
    this.details = error || {};
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function headersFor(v) {
  const headers = { 'content-type': 'application/json' };
  if (v) {
    headers['x-volunteer-id'] = v.id;
    headers['x-volunteer-name'] = encodeURIComponent(v.name);
  }
  return headers;
}

/**
 * Fetch with retries on network failure only. Safe because every write the
 * UI retries is idempotent: claims carry a claimId the server deduplicates,
 * and transitions are guarded by the bundle's current state.
 */
export async function api(method, path, body, { as, retries = 2, signal, auth = false } = {}) {
  const headers = headersFor(as || getVolunteer());
  if (auth) {
    // Coordinator calls only: an Authorization header on every poll would
    // force a CORS preflight per request for no benefit.
    const authorization = await authorizationHeader();
    if (!authorization) throw new ApiError(401, { code: 'UNAUTHENTICATED', message: 'Sign in as a coordinator to do this.' });
    headers.authorization = authorization;
  }
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (attempt >= retries) throw new ApiError(0, { code: 'NETWORK', message: 'No connection. Check your signal and try again.' });
      await sleep(300 * 2 ** attempt);
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (auth && res.status === 401) {
      sessionRejected();
      throw new ApiError(401, { code: 'UNAUTHENTICATED', message: 'Your coordinator session ended. Sign in again.' });
    }
    if (res.status === 429) {
      throw new ApiError(429, { code: 'RATE_LIMITED', message: data.error?.message || 'Too many requests. Wait a moment and try again.', ...data.error });
    }
    if (!res.ok) throw new ApiError(res.status, data.error);
    return data;
  }
}

/**
 * A single request with no retries, returning the raw outcome and the
 * client-measured timing. Used by the Race lab, which must show what really
 * happened to each request.
 */
export async function timedRequest(method, path, body, { as } = {}) {
  const sentAt = performance.now();
  try {
    const res = await fetch(BASE + path, { method, headers: headersFor(as), body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, sentAt, receivedAt: performance.now() };
  } catch {
    return { status: 0, data: { error: { code: 'NETWORK', message: 'Network error' } }, sentAt, receivedAt: performance.now() };
  }
}

export const newClaimId = () => crypto.randomUUID();
