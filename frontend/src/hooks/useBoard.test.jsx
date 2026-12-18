import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { connectionState, useBoard } from './useBoard.js';
import { board, jsonResponse } from '../test/fixtures.js';

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

describe('useBoard', () => {
  it('drops a slow, older response that arrives after a newer one', async () => {
    const slow = deferred();
    const fetch = vi.fn()
      .mockImplementationOnce(() => slow.promise) // initial load (older)
      .mockImplementationOnce(async () => jsonResponse(200, board({ stats: { ...board().stats, itemsStillNeeded: 1 } }))); // forced refresh (newer)
    vi.stubGlobal('fetch', fetch);

    const { result } = renderHook(() => useBoard({ identityKey: 'v1', intervalMs: 60_000 }));
    await act(() => result.current.refresh({ force: true }));
    expect(result.current.data.stats.itemsStillNeeded).toBe(1);

    await act(async () => { slow.resolve(jsonResponse(200, board({ stats: { ...board().stats, itemsStillNeeded: 999 } }))); await slow.promise; });
    expect(result.current.data.stats.itemsStillNeeded).toBe(1);
  });

  it('keeps the last snapshot on failure and counts failures', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse(200, board()))
      .mockRejectedValue(new TypeError('offline'));
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useBoard({ identityKey: 'v1', intervalMs: 60_000 }));
    await waitFor(() => expect(result.current.data).not.toBeNull());
    await act(() => result.current.refresh({ force: true }));
    await act(() => result.current.refresh({ force: true }));
    expect(result.current.data.stats.itemsStillNeeded).toBe(80);
    expect(result.current.failures).toBe(2);
  });

  it('corrects for server clock offset', async () => {
    const serverTime = Date.now() + 5 * 60e3; // server is 5 minutes ahead
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, board({ serverTime }))));
    const { result } = renderHook(() => useBoard({ identityKey: 'v1', intervalMs: 60_000 }));
    await waitFor(() => expect(result.current.data).not.toBeNull());
    expect(Math.abs(result.current.serverNow() - (Date.now() + 5 * 60e3))).toBeLessThan(1000);
  });

  it('shares an in-flight poll but never a forced refresh', async () => {
    const d = deferred();
    const fetch = vi.fn().mockImplementation(() => d.promise);
    vi.stubGlobal('fetch', fetch);
    const { result } = renderHook(() => useBoard({ identityKey: 'v1', intervalMs: 60_000 }));
    expect(fetch).toHaveBeenCalledTimes(1);
    act(() => { result.current.refresh(); result.current.refresh(); });
    expect(fetch).toHaveBeenCalledTimes(1);
    act(() => { result.current.refresh({ force: true }); });
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => { d.resolve(jsonResponse(200, board())); await d.promise; });
  });
});

describe('connectionState', () => {
  const now = 100_000;
  it.each([
    [{ data: null, receivedAt: 0, failures: 0 }, true, 'connecting'],
    [{ data: null, receivedAt: 0, failures: 1 }, true, 'unreachable'],
    [{ data: {}, receivedAt: now - 1000, failures: 0 }, true, 'live'],
    [{ data: {}, receivedAt: now - 13_000, failures: 0 }, true, 'stale'],
    [{ data: {}, receivedAt: now, failures: 1 }, true, 'stale'],
    [{ data: {}, receivedAt: now, failures: 3 }, true, 'unreachable'],
    [{ data: {}, receivedAt: now, failures: 0 }, false, 'offline'],
  ])('%o online=%s → %s', (snap, online, expected) => expect(connectionState(snap, now, online)).toBe(expected));
});
