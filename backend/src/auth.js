// Coordinator identity and authorization.
//
// Volunteers stay anonymous (x-volunteer-* headers). Coordinators sign in with
// Amazon Cognito; API Gateway's JWT authorizer verifies the ID token's
// signature, issuer, audience and expiry on the protected routes and puts the
// verified claims in event.requestContext.authorizer.jwt.claims. This module
// only ever reads claims from there, never from a header the client controls,
// and every protected service call checks role AND resource ownership again,
// so a request that reaches the Lambda through the anonymous /{proxy+} route
// (e.g. /api/needs or /needs/) is still refused.
import { HttpError } from './errors.js';

export const GROUPS = {
  ADMIN: 'admins',
  SHELTER: 'shelter-coordinators',
  DONATION: 'donation-coordinators',
};

/** Routes that require a coordinator. template.yaml attaches the JWT authorizer to exactly these (a test checks). */
export const PROTECTED_ROUTES = [
  ['GET', '/me'],
  ['POST', '/needs'],
  ['PATCH', '/needs/{id}'],
  ['POST', '/bundles'],
];

export const unauthorized = (msg = 'Sign in as a coordinator to do this') => new HttpError(401, 'UNAUTHENTICATED', msg);
export const forbidden = (msg) => new HttpError(403, 'FORBIDDEN', msg);

// HTTP API passes array claims either as a real array or as "[a b c]".
function list(v) {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v !== 'string' || !v.trim()) return [];
  const s = v.trim().replace(/^\[|\]$/g, '');
  return s.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
}

/** The verified coordinator for this request, or null. */
export function coordinatorFrom(event) {
  const c = event?.requestContext?.authorizer?.jwt?.claims;
  if (!c || !c.sub) return null;
  // Only ID tokens carry custom attributes and the audience we expect.
  if (c.token_use && c.token_use !== 'id') return null;
  const groups = list(c['cognito:groups']);
  return {
    sub: String(c.sub),
    name: String(c.name || c.email || 'Coordinator').slice(0, 40),
    email: c.email ? String(c.email) : undefined,
    groups,
    isAdmin: groups.includes(GROUPS.ADMIN),
    shelterIds: list(c['custom:shelter_ids']),
    pointIds: list(c['custom:point_ids']),
  };
}

export function requireCoordinator(actor) {
  if (!actor) throw unauthorized();
  return actor;
}

export function assertCanManageShelter(actor, shelterId) {
  requireCoordinator(actor);
  if (actor.isAdmin) return;
  if (!actor.groups.includes(GROUPS.SHELTER)) throw forbidden('Only shelter coordinators can change shelter requests');
  if (!actor.shelterIds.includes(shelterId)) throw forbidden('You can only manage requests for your own shelter');
}

export function assertCanLogAtPoint(actor, pointId) {
  requireCoordinator(actor);
  if (actor.isAdmin) return;
  if (!actor.groups.includes(GROUPS.DONATION)) throw forbidden('Only donation coordinators can log donations');
  if (!actor.pointIds.includes(pointId)) throw forbidden('You can only log donations at your own collection point');
}

/** What the UI may show about the signed-in coordinator (echoed by GET /me). */
export const publicCoordinator = (a) => a && ({
  name: a.name, email: a.email, groups: a.groups, isAdmin: a.isAdmin, shelterIds: a.shelterIds, pointIds: a.pointIds,
});
