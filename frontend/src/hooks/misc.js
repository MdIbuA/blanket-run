import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** Re-render every `ms` (only while mounted). Used for "x ago" and countdowns. */
export function useNow(ms = 1000, enabled = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return undefined;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms, enabled]);
  return now;
}

const onlineStore = {
  subscribe(cb) {
    window.addEventListener('online', cb);
    window.addEventListener('offline', cb);
    return () => {
      window.removeEventListener('online', cb);
      window.removeEventListener('offline', cb);
    };
  },
  get: () => navigator.onLine,
};
export const useOnline = () => useSyncExternalStore(onlineStore.subscribe, onlineStore.get, () => true);

/**
 * Tracks pending mutations by key. `run` ignores a second call for a key that
 * is already in flight, so a double tap can never submit twice.
 */
export function usePending() {
  const ref = useRef(new Set());
  const [pending, setPending] = useState(() => new Set());
  const run = useCallback(async (key, fn) => {
    if (ref.current.has(key)) return undefined;
    ref.current.add(key);
    setPending(new Set(ref.current));
    try {
      return await fn();
    } finally {
      ref.current.delete(key);
      setPending(new Set(ref.current));
    }
  }, []);
  const isPending = useCallback((key) => pending.has(key), [pending]);
  return { run, isPending, anyPending: pending.size > 0 };
}

// ------------------------------------------------------------------ theme
const THEME_KEY = 'blanketrun.theme';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function resolveTheme(pref) {
  if (pref === 'light' || pref === 'dark') return pref;
  return media().matches ? 'dark' : 'light';
}

export function useTheme() {
  const [pref, setPref] = useState(() => localStorage.getItem(THEME_KEY) || 'system');
  useEffect(() => {
    const apply = () => {
      document.documentElement.dataset.theme = resolveTheme(pref);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolveTheme(pref) === 'dark' ? '#0a0c0f' : '#f5f6f8');
    };
    apply();
    localStorage.setItem(THEME_KEY, pref);
    if (pref !== 'system') return undefined;
    const m = media();
    m.addEventListener('change', apply);
    return () => m.removeEventListener('change', apply);
  }, [pref]);
  return [pref, setPref];
}

// ------------------------------------------------------------------ routing
function parseHash() {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path: path || '/', params: Object.fromEntries(new URLSearchParams(qs || '')) };
}

export function useHashRoute() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const navigate = useCallback((to) => {
    if (`#${to}` !== window.location.hash) window.location.hash = to;
  }, []);
  return [route, navigate];
}

export function useMediaQuery(q) {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(q);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(q).matches,
    () => false,
  );
}
