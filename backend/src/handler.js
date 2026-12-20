// One Lambda behind an API Gateway HTTP API. A small router keeps cold starts
// to one function and the deploy to one resource; each route is still a pure
// service call, so splitting into per-route functions later is mechanical.
import * as svc from './service.js';
import { seedData } from './seed.js';
import { HttpError } from './errors.js';
import { coordinatorFrom, publicCoordinator, requireCoordinator } from './auth.js';
import { checkWriteRate } from './ratelimit.js';

const CORS = {
  'access-control-allow-origin': process.env.ALLOWED_ORIGIN || '*',
  'access-control-allow-headers': 'authorization,content-type,x-volunteer-id,x-volunteer-name',
  'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
};

const json = (statusCode, body, extra = {}) => ({
  statusCode,
  headers: { 'content-type': 'application/json', ...CORS, ...extra },
  body: JSON.stringify(body),
});

function volunteerFrom(headers) {
  const id = headers['x-volunteer-id'];
  const name = headers['x-volunteer-name'] && decodeURIComponent(headers['x-volunteer-name']);
  if (!id || !name) return null;
  if (!/^[\w-]{4,40}$/.test(id)) return null;
  return { id, name: name.trim().slice(0, 30) };
}

const routes = [
  ['GET', /^\/state$/, ({ volunteer }) => svc.getState(volunteer)],
  ['GET', /^\/needs\/([\w-]+)\/matches$/, ({ params }) => svc.matchesForNeed(params[0])],
  ['GET', /^\/me$/, ({ actor }) => ({ coordinator: publicCoordinator(requireCoordinator(actor)) })],
  // Coordinator routes: API Gateway's JWT authorizer guards them, and the
  // service checks role and ownership again from the verified claims.
  ['POST', /^\/needs$/, ({ body, actor }) => svc.createNeed(body, actor)],
  ['PATCH', /^\/needs\/([\w-]+)$/, ({ params, body, actor }) => svc.updateNeed(params[0], body, actor)],
  ['POST', /^\/bundles$/, ({ body, actor }) => svc.createBundle(body, actor)],
  ['POST', /^\/bundles\/([\w-]+)\/claim$/, ({ params, body, volunteer }) => svc.claimBundle(params[0], body, volunteer)],
  ['POST', /^\/bundles\/([\w-]+)\/release$/, ({ params, volunteer }) => svc.releaseBundle(params[0], volunteer)],
  ['POST', /^\/bundles\/([\w-]+)\/pickup$/, ({ params, volunteer }) => svc.pickupBundle(params[0], volunteer)],
  ['POST', /^\/bundles\/([\w-]+)\/deliver$/, ({ params, body, volunteer }) => svc.deliverBundle(params[0], body, volunteer)],
];

// Direct Lambda invocations (not via API Gateway) for operators. Only callers
// with lambda:InvokeFunction in IAM can reach this, so no shared secret is
// needed and there is no admin route on the public API.
async function adminInvoke(action) {
  if (action === 'seed-if-empty') {
    const { points } = await svc.getState(null);
    if (points.length) return { seeded: false, reason: 'already has data' };
  } else if (action === 'reset') {
    await svc.deleteAll();
  } else {
    return { error: `unknown admin action ${action}` };
  }
  await svc.writeAll(seedData());
  return { seeded: true };
}

export async function handler(event) {
  if (event.admin && !event.requestContext) return adminInvoke(event.admin);
  const method = event.requestContext?.http?.method || event.httpMethod;
  const path = (event.rawPath || event.path || '/').replace(/^\/api/, '').replace(/\/$/, '') || '/';
  if (method === 'OPTIONS') return { statusCode: 204, headers: CORS };

  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  let body = {};
  if (event.body) {
    try {
      body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body);
    } catch {
      return json(400, { error: { code: 'BAD_JSON', message: 'Body must be JSON' } });
    }
  }

  for (const [m, re, fn] of routes) {
    if (m !== method) continue;
    const match = path.match(re);
    if (!match) continue;
    const volunteer = volunteerFrom(headers);
    const actor = coordinatorFrom(event);
    try {
      if (method !== 'GET') {
        await checkWriteRate({ volunteerId: actor ? `c-${actor.sub}` : volunteer?.id, ip: event.requestContext?.http?.sourceIp });
      }
      const result = await fn({ params: match.slice(1), body, headers, volunteer, actor });
      return json(200, result);
    } catch (e) {
      if (e instanceof HttpError) {
        const extra = e.details?.retryAfter ? { 'retry-after': String(e.details.retryAfter) } : {};
        return json(e.status, { error: { code: e.code, message: e.message, ...e.details } }, extra);
      }
      console.error(e);
      return json(500, { error: { code: 'INTERNAL', message: 'Something went wrong on our side' } });
    }
  }
  return json(404, { error: { code: 'NO_ROUTE', message: `No route for ${method} ${path}` } });
}
