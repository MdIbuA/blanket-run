import { describe, expect, it, vi } from 'vitest';
import { api, ApiError, validateName, saveVolunteer, getVolunteer } from './api.js';
import { countdown, timeAgo } from './format.js';
import { coverageByType, selectNeeds, stockForNeed } from './domain.js';
import { board, jsonResponse } from '../test/fixtures.js';

describe('validateName', () => {
  it.each([
    ['', 'at least 2'], ['A', 'at least 2'], ['  ', 'at least 2'],
    ['x'.repeat(31), 'under 30'], ['R2D2', 'letters'], ['<b>', 'letters'],
  ])('rejects %j', (name, msg) => expect(validateName(name)).toMatch(new RegExp(msg)));
  it.each(['Ibrahim', 'Anne-Marie', "D'Souza", 'Zoë', 'प्रिया', 'Md. Ibrahim'])('accepts %j', (name) => expect(validateName(name)).toBeNull());
});

describe('volunteer identity', () => {
  it('keeps the same id across renames', () => {
    const a = saveVolunteer('Asha');
    const b = saveVolunteer('  Asha K ');
    expect(b.id).toBe(a.id);
    expect(getVolunteer()).toEqual({ id: a.id, name: 'Asha K' });
  });
  it('ignores corrupt storage', () => {
    localStorage.setItem('blanketrun.volunteer', '{nope');
    expect(getVolunteer()).toBeNull();
  });
});

describe('api() retries', () => {
  it('retries a network failure with the identical body, so the claimId is reused', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetch);
    await expect(api('POST', '/bundles/b1/claim', { claimId: 'c-123' }, { as: { id: 'v1', name: 'A' } })).resolves.toEqual({ ok: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].body).toBe(JSON.stringify({ claimId: 'c-123' }));
    expect(fetch.mock.calls[1][1].body).toBe(fetch.mock.calls[0][1].body);
    expect(fetch.mock.calls[1][1].headers['x-volunteer-id']).toBe('v1');
  });

  it('never retries an answer from the server (a 409 is a real conflict)', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse(409, { error: { code: 'ALREADY_CLAIMED', message: 'taken', alternatives: [] } }));
    vi.stubGlobal('fetch', fetch);
    const err = await api('POST', '/bundles/b1/claim', { claimId: 'c' }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('ALREADY_CLAIMED');
    expect(err.details.alternatives).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up after the retry budget with a NETWORK error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    const err = await api('GET', '/state', null, { retries: 0 }).catch((e) => e);
    expect(err.code).toBe('NETWORK');
  });
});

describe('format', () => {
  it('counts down and never goes negative', () => {
    expect(countdown(90 * 60e3, 0)).toBe('1:30:00');
    expect(countdown(65e3, 0)).toBe('1:05');
    expect(countdown(0, 5000)).toBe('0:00');
  });
  it('describes recency', () => {
    expect(timeAgo(1000, 3000)).toBe('just now');
    expect(timeAgo(0, 1)).toBe('');
    expect(timeAgo(1000, 1000 + 2.5 * 3600e3)).toBe('2h ago');
  });
});

describe('domain selectors', () => {
  const s = board();
  it('counts only AVAILABLE stock for a need', () => {
    expect(stockForNeed(s.needs[0], s)).toMatchObject({ qty: 30, bundles: 1 });
  });
  it('hides covered needs by default and sorts by urgency', () => {
    const rows = selectNeeds(s);
    expect(rows.map((r) => r.need.id)).toEqual(['n1', 'n3']);
    expect(selectNeeds(s, { hideCovered: false })).toHaveLength(3);
  });
  it('filters by search, urgency and item', () => {
    expect(selectNeeds(s, { query: 'sarai' }).map((r) => r.need.id)).toEqual(['n3']);
    expect(selectNeeds(s, { urgency: 'critical' }).map((r) => r.need.id)).toEqual(['n1']);
    expect(selectNeeds(s, { itemType: 'sweater' }).map((r) => r.need.id)).toEqual(['n3']);
    expect(selectNeeds(s, { query: 'nothing matches' })).toEqual([]);
  });
  it('computes coverage and shortfall per item', () => {
    const blankets = coverageByType(s).find((r) => r.type === 'blanket');
    expect(blankets).toMatchObject({ requested: 90, fulfilled: 30, pledged: 20, open: 40, stock: 30, shortfall: 10 });
  });
});
