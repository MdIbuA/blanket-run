import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, newClaimId } from '../lib/api.js';
import { bestNeedFor, byId } from '../lib/domain.js';
import { clock } from '../lib/format.js';
import { usePending } from '../hooks/misc.js';
import { useToast } from '../ui/toasts.jsx';

const OpsCtx = createContext(null);
export const useOps = () => useContext(OpsCtx);

/**
 * All mutations live here so every screen gets the same guarantees:
 * - one in-flight request per target (no double submits),
 * - nothing shown as done until the server confirms it,
 * - an immediate forced refresh afterwards,
 * - no writes while the browser reports it is offline.
 */
export function OpsProvider({ board, online, volunteer, navigate, children }) {
  const { data, refresh, serverNow } = board;
  const { toast, announce } = useToast();
  const { run, isPending } = usePending();
  const [conflict, setConflict] = useState(null);
  const acted = useRef(new Set()); // runs this device released or delivered

  const guard = useCallback(() => {
    if (online) return true;
    toast('error', 'You’re offline', 'Nothing was sent. Try again when you have signal.');
    return false;
  }, [online, toast]);

  const fail = useCallback((e) => {
    if (!(e instanceof ApiError)) throw e;
    const title = {
      NETWORK: 'Couldn’t reach the server',
      CLAIM_LIMIT: 'You already have 3 active runs',
      RATE_LIMITED: 'Slow down a moment',
      UNAUTHENTICATED: 'Coordinator sign-in needed',
      FORBIDDEN: 'Not allowed for your account',
    }[e.code] || 'That didn’t go through';
    toast('error', title, e.message);
  }, [toast]);

  const claim = useCallback((bundle, needId) => {
    if (!guard() || !data) return undefined;
    const need = needId ? data.needs.find((n) => n.id === needId) : bestNeedFor(bundle, data);
    // One claimId per tap. api() retries network failures with the same id,
    // so a lost response is recognised by the server as the same claim.
    const claimId = newClaimId();
    return run(`bundle:${bundle.id}`, async () => {
      try {
        await api('POST', `/bundles/${bundle.id}/claim`, { claimId, needId: need?.id });
        const point = data.points.find((p) => p.id === bundle.pointId);
        const shelter = need && byId(data.shelters)[need.shelterId];
        setConflict(null);
        toast('success', `Claimed ${bundle.qty} ${data.itemTypes[bundle.itemType].toLowerCase()}`,
          `Pick up at ${point?.name} by ${clock(serverNow() + 90 * 60e3)}${shelter ? ` · deliver to ${shelter.name}` : ''}.`);
        announce('Claim confirmed. It is now in My runs.');
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'ALREADY_CLAIMED' || e.code === 'ALREADY_DELIVERED')) {
          setConflict({ ...e.details, needId: need?.id, attemptedId: bundle.id });
        } else fail(e);
      } finally {
        refresh({ force: true });
      }
    });
  }, [guard, data, run, toast, announce, fail, refresh, serverNow]);

  const transition = useCallback((b, action, body, success) => {
    if (!guard()) return undefined;
    return run(`bundle:${b.id}`, async () => {
      try {
        await api('POST', `/bundles/${b.id}/${action}`, body);
        if (action === 'release' || action === 'deliver') acted.current.add(b.id);
        toast('success', ...success);
      } catch (e) {
        fail(e);
      } finally {
        refresh({ force: true });
      }
    });
  }, [guard, run, toast, fail, refresh]);

  const release = useCallback((b) => transition(b, 'release', null, ['Released', 'The bundle is back in the pool for another volunteer.']), [transition]);
  const pickup = useCallback((b) => transition(b, 'pickup', null, ['Marked as picked up', 'Your claim no longer expires. Drive safely.']), [transition]);
  const deliver = useCallback((b, shelterId) => {
    const name = shelterId ? byId(data?.shelters)[shelterId]?.name : byId(data?.shelters)[b.shelterId]?.name;
    return transition(b, 'deliver', { shelterId }, ['Delivery recorded', `${b.qty} ${data?.itemTypes[b.itemType].toLowerCase()} delivered to ${name}.`]);
  }, [transition, data]);

  /** Returns { ok } or { conflict: latestNeed } so the form can recover inline. */
  const updateNeed = useCallback((need, { requested, urgency }) => {
    if (!guard()) return Promise.resolve({ ok: false });
    return run(`need:${need.id}`, async () => {
      try {
        await api('PATCH', `/needs/${need.id}`, { requested: Number(requested), urgency, expectedVersion: need.version }, { auth: true });
        toast('success', 'Request updated', 'Volunteers already on the way see the change on their next refresh.');
        return { ok: true };
      } catch (e) {
        if (e instanceof ApiError && e.code === 'STALE_NEED') return { conflict: e.details.need };
        fail(e);
        return { ok: false };
      } finally {
        refresh({ force: true });
      }
    });
  }, [guard, run, toast, fail, refresh]);

  const createNeed = useCallback((body) => {
    if (!guard()) return Promise.resolve({ ok: false });
    return run('need:new', async () => {
      try {
        const n = await api('POST', '/needs', body, { auth: true });
        toast('success', 'Request posted', 'It is live on the needs board.');
        return { ok: true, need: n };
      } catch (e) {
        fail(e);
        return { ok: false, error: e };
      } finally {
        refresh({ force: true });
      }
    });
  }, [guard, run, toast, fail, refresh]);

  const createBundle = useCallback((body) => {
    if (!guard()) return Promise.resolve({ ok: false });
    return run('bundle:new', async () => {
      try {
        const b = await api('POST', '/bundles', body, { auth: true });
        toast('success', 'Bundle logged', 'Volunteers can claim it now.');
        return { ok: true, bundle: b };
      } catch (e) {
        fail(e);
        return { ok: false, error: e };
      } finally {
        refresh({ force: true });
      }
    });
  }, [guard, run, toast, fail, refresh]);

  // A run that disappears without this device releasing or delivering it means
  // the 90-minute lease ran out (and maybe someone else claimed it). Say so.
  const prevRuns = useRef(null);
  useEffect(() => {
    if (!data) return;
    const now = new Map(data.myRuns.map((b) => [b.id, b]));
    const delivered = new Set((data.myHistory || []).map((b) => b.id));
    if (prevRuns.current) {
      for (const [id, b] of prevRuns.current) {
        if (!now.has(id) && !acted.current.has(id) && !delivered.has(id)) {
          toast('warning', 'A claim expired', `Your hold on ${b.qty} ${data.itemTypes[b.itemType].toLowerCase()} ran out and went back to the pool.`);
          announce('One of your claims expired.');
        }
      }
    }
    prevRuns.current = now;
  }, [data, toast, announce]);

  // Reset when the volunteer changes.
  useEffect(() => {
    prevRuns.current = null;
    acted.current = new Set();
  }, [volunteer?.id]);

  const value = useMemo(() => ({
    data, serverNow, online, volunteer, navigate, isPending, refresh,
    claim, release, pickup, deliver, updateNeed, createNeed, createBundle,
    conflict, clearConflict: () => setConflict(null),
  }), [data, serverNow, online, volunteer, navigate, isPending, refresh, claim, release, pickup, deliver, updateNeed, createNeed, createBundle, conflict]);

  return <OpsCtx.Provider value={value}>{children}</OpsCtx.Provider>;
}
