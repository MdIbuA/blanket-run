// Coordinator sign-in. Volunteers never sign in; shelter and donation
// coordinators do, so that only they can change requests and log donations.
//
// Production: Amazon Cognito hosted sign-in, authorization code + PKCE, no
// client secret and no extra dependency. The ID token is sent as a bearer
// token on coordinator calls only; API Gateway verifies it. Tokens live in
// sessionStorage (cleared when the tab closes), never in localStorage.
//
// Local development and e2e (no VITE_COGNITO_* set): a dev sign-in builds an
// unsigned "Dev" token that only backend/src/local.js understands. A deployed
// API rejects it at the JWT authorizer, so this cannot weaken production.
const DOMAIN = (import.meta.env.VITE_COGNITO_DOMAIN || '').replace(/\/$/, '');
const CLIENT_ID = import.meta.env.VITE_COGNITO_CLIENT_ID || '';
export const COGNITO = Boolean(DOMAIN && CLIENT_ID);

const KEY = 'blanketrun.coordinator';
const PKCE_KEY = 'blanketrun.pkce';
const listeners = new Set();

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlJson = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

/** Decodes (does not verify) a JWT payload, for display only. The server verifies. */
export function decodeJwt(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(atob(part).split('').map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''));
    return JSON.parse(json);
  } catch {
    return null;
  }
}

const list = (v) => (Array.isArray(v) ? v : String(v || '').replace(/^\[|\]$/g, '').split(/[\s,]+/)).map((x) => String(x).trim()).filter(Boolean);

/** UI-facing view of claims (mirrors backend/src/auth.js). */
export function profileFrom(claims) {
  if (!claims?.sub) return null;
  const groups = list(claims['cognito:groups']);
  return {
    name: claims.name || claims.email || 'Coordinator',
    email: claims.email,
    groups,
    isAdmin: groups.includes('admins'),
    shelterIds: list(claims['custom:shelter_ids']),
    pointIds: list(claims['custom:point_ids']),
  };
}

function read() {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY));
    return s && typeof s.token === 'string' ? s : null;
  } catch {
    return null;
  }
}

function write(session) {
  if (session) sessionStorage.setItem(KEY, JSON.stringify(session));
  else sessionStorage.removeItem(KEY);
  for (const fn of listeners) fn();
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Current coordinator profile, or null. */
export function getCoordinator() {
  const s = read();
  return s ? profileFrom(s.claims) : null;
}

export function signOut() {
  write(null);
  if (COGNITO) {
    const back = `${window.location.origin}/`;
    window.location.assign(`${DOMAIN}/logout?client_id=${encodeURIComponent(CLIENT_ID)}&logout_uri=${encodeURIComponent(back)}`);
  }
}

/** Local-only sign-in for development and browser tests. */
export function devSignIn({ name, role, ids }) {
  if (COGNITO) throw new Error('Dev sign-in is disabled when Cognito is configured');
  const group = role === 'admin' ? 'admins' : role === 'shelter' ? 'shelter-coordinators' : 'donation-coordinators';
  const claims = {
    sub: `dev-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    token_use: 'id',
    'cognito:groups': `[${group}]`,
    ...(role === 'shelter' ? { 'custom:shelter_ids': ids.join(',') } : {}),
    ...(role === 'donation' ? { 'custom:point_ids': ids.join(',') } : {}),
  };
  write({ mode: 'dev', token: b64urlJson(claims), claims, exp: Date.now() + 8 * 3600e3 });
}

async function sha256(text) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
}

/** Sends the browser to Cognito's hosted sign-in. Comes back to `/` with ?code. */
export async function signIn() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, back: window.location.hash || '#/' }));
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: `${window.location.origin}/`,
    scope: 'openid email profile',
    code_challenge_method: 'S256',
    code_challenge: b64url(await sha256(verifier)),
    state,
  });
  window.location.assign(`${DOMAIN}/oauth2/authorize?${q}`);
}

async function tokenRequest(params) {
  const res = await fetch(`${DOMAIN}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params }),
  });
  if (!res.ok) throw new Error(`Sign-in failed (${res.status})`);
  return res.json();
}

function saveTokens({ id_token: token, refresh_token: refresh }, previousRefresh) {
  const claims = decodeJwt(token);
  if (!claims) throw new Error('Sign-in returned an unreadable token');
  write({ mode: 'cognito', token, refresh: refresh || previousRefresh, claims, exp: claims.exp * 1000 });
}

/**
 * Call once at startup. If the page is Cognito's redirect back (?code=&state=),
 * exchanges the code for tokens and restores the screen the user signed in from.
 * Returns an error message if sign-in failed, else null.
 */
export async function completeSignIn() {
  if (!COGNITO) return null;
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const err = url.searchParams.get('error_description') || url.searchParams.get('error');
  if (!code && !err) return null;
  const saved = JSON.parse(sessionStorage.getItem(PKCE_KEY) || 'null');
  sessionStorage.removeItem(PKCE_KEY);
  const clean = () => window.history.replaceState(null, '', `${url.pathname}${saved?.back || '#/'}`);
  try {
    if (err) throw new Error(err);
    if (!saved || saved.state !== state) throw new Error('Sign-in could not be verified (state mismatch). Try again.');
    saveTokens(await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: `${window.location.origin}/`, code_verifier: saved.verifier }));
    return null;
  } catch (e) {
    return e.message;
  } finally {
    clean();
  }
}

/** The Authorization header value for a coordinator call, refreshing if needed; null when signed out. */
export async function authorizationHeader() {
  const s = read();
  if (!s) return null;
  if (s.mode === 'dev') return `Dev ${s.token}`;
  if (s.exp - Date.now() < 60_000) {
    if (!s.refresh) { write(null); return null; }
    try {
      saveTokens(await tokenRequest({ grant_type: 'refresh_token', refresh_token: s.refresh }), s.refresh);
    } catch {
      write(null);
      return null;
    }
  }
  return `Bearer ${read().token}`;
}

/** Forget the session after the API refused it (expired or revoked). */
export function sessionRejected() {
  write(null);
}
