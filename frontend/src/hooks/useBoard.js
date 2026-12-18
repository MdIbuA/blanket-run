import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';

export const POLL_MS = 4000;
export const STALE_AFTER_MS = 12000;

/**
 * The single source of truth for the board: GET /state, polled while the tab
 * is visible, refreshed immediately after every mutation.
 *
 * Guarantees:
 * - Server-authoritative: the UI only ever renders what the server returned.
 * - Ordered: every request gets a sequence number. A response older than one
 *   already applied is dropped, so a slow poll can never overwrite fresher
 *   data from a post-mutation refresh.
 * - Deduplicated: background polls share an in-flight request; refreshes
 *   after a mutation (force) always start a new one.
 * - Resilient: on failure the last good snapshot is kept, and the failure
 *   count lets the UI mark it as stale instead of blanking the screen.
 */
export function useBoard({ identityKey, intervalMs = POLL_MS } = {}) {
  const [snap, setSnap] = useState({ data: null, receivedAt: 0, failures: 0, lastError: null, loading: true });
  const offset = useRef(0);
  const seq = useRef(0);
  const applied = useRef(0);
  const inflight = useRef(null);

  const refresh = useCallback(({ force = false } = {}) => {
    if (inflight.current && !force) return inflight.current;
    const mine = ++seq.current;
    const p = api('GET', '/state', null, { retries: 0 }).then(
      (s) => {
        if (mine < applied.current) return;
        applied.current = mine;
        offset.current = s.serverTime - Date.now();
        setSnap({ data: s, receivedAt: Date.now(), failures: 0, lastError: null, loading: false });
      },
      (e) => {
        if (mine < applied.current) return;
        setSnap((prev) => ({ ...prev, failures: prev.failures + 1, lastError: e, loading: false }));
      },
    );
    inflight.current = p;
    p.finally(() => {
      if (inflight.current === p) inflight.current = null;
    });
    return p;
  }, []);

  // A change of volunteer changes "my runs": fetch straight away.
  useEffect(() => {
    refresh({ force: true });
  }, [identityKey, refresh]);

  useEffect(() => {
    let timer;
    let stopped = false;
    const loop = async () => {
      if (document.visibilityState === 'visible') await refresh();
      if (!stopped) timer = setTimeout(loop, intervalMs);
    };
    timer = setTimeout(loop, intervalMs);
    const wake = () => document.visibilityState === 'visible' && refresh({ force: true });
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, [refresh, intervalMs]);

  const serverNow = useCallback(() => Date.now() + offset.current, []);

  return { ...snap, refresh, serverNow };
}

/** Connection state for the shell, derived from the snapshot and the browser. */
export function connectionState({ data, receivedAt, failures }, now, online) {
  if (!online) return 'offline';
  if (!data) return failures > 0 ? 'unreachable' : 'connecting';
  if (failures >= 3) return 'unreachable';
  if (failures > 0 || now - receivedAt > STALE_AFTER_MS) return 'stale';
  return 'live';
}
