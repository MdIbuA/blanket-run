import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '../ui/toasts.jsx';
import { OpsProvider, useOps } from './ops.jsx';
import { ConflictDialog } from './runs/ConflictDialog.jsx';
import { MyRuns } from './runs/MyRuns.jsx';
import { ShelterDesk } from './shelter/ShelterDesk.jsx';
import { Onboarding } from './onboarding/Onboarding.jsx';
import { board, jsonResponse } from '../test/fixtures.js';

const me = { id: 'v-me', name: 'Asha' };

function Harness({ data, children, online = true, refresh = vi.fn(async () => {}) }) {
  const b = { data, refresh, serverNow: () => data.serverTime };
  return (
    <ToastProvider>
      <OpsProvider board={b} online={online} volunteer={me} navigate={vi.fn()}>
        {children}
        <ConflictDialog />
      </OpsProvider>
    </ToastProvider>
  );
}

function ClaimButton({ bundleId }) {
  const { data, claim } = useOps();
  return <button type="button" onClick={() => claim(data.bundles.find((b) => b.id === bundleId), 'n1')}>claim it</button>;
}

describe('claims and conflicts', () => {
  it('a 409 opens the conflict dialog naming the winner and offering alternatives; claiming one sends a new claimId', async () => {
    const data = board();
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse(409, { error: {
        code: 'ALREADY_CLAIMED', message: 'taken',
        bundle: { ...data.bundles[0], status: 'CLAIMED', claimedBy: 'v-x', claimedByName: 'Meera' },
        alternatives: [{ bundle: { id: 'b9', pointId: 'p2', itemType: 'blanket', qty: 25, status: 'AVAILABLE' }, point: data.points[1], km: 3.2 }],
      } }))
      .mockResolvedValueOnce(jsonResponse(200, { bundle: { id: 'b9' } }));
    vi.stubGlobal('fetch', fetch);
    const refresh = vi.fn(async () => {});
    render(<Harness data={data} refresh={refresh}><ClaimButton bundleId="b1" /></Harness>);

    await userEvent.click(screen.getByRole('button', { name: 'claim it' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Meera claimed these 30 blankets/)).toBeTruthy();
    expect(within(dialog).getByText('Hall')).toBeTruthy();
    expect(within(dialog).getByText(/3.2 km/)).toBeTruthy();
    expect(refresh).toHaveBeenCalledWith({ force: true });

    await userEvent.click(within(dialog).getByRole('button', { name: 'Claim this' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const [first, second] = fetch.mock.calls.map((c) => JSON.parse(c[1].body));
    expect(fetch.mock.calls[1][0]).toMatch(/\/bundles\/b9\/claim$/);
    expect(second.needId).toBe('n1');
    expect(second.claimId).not.toBe(first.claimId);
    await screen.findByText(/^Claimed 25 blankets/);
  });

  it('refuses to send writes while offline', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<Harness data={board()} online={false}><ClaimButton bundleId="b1" /></Harness>);
    await userEvent.click(screen.getByRole('button', { name: 'claim it' }));
    await screen.findByText('You’re offline');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('My runs', () => {
  const run = { id: 'b5', pointId: 'p1', itemType: 'blanket', qty: 20, status: 'CLAIMED', claimedBy: 'v-me', shelterId: 's1', needId: 'n1' };

  it('shows the lease countdown from server time and ticks', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'Date'] });
    const data = board({ myRuns: [{ ...run, leaseUntil: board().serverTime + 90 * 60e3, claimedAt: board().serverTime }] });
    render(<Harness data={data}><MyRuns route={{ path: '/runs', params: {} }} /></Harness>);
    expect(screen.getByRole('timer').textContent).toBe('1:30:00');
    expect(screen.getByRole('button', { name: /picked it up/ })).toBeTruthy();
    vi.useRealTimers();
  });

  it('warns when the shelter lowered its request and offers reroutes after pickup', () => {
    const data = board({
      myRuns: [{ ...run, status: 'PICKED_UP', pickedUpAt: board().serverTime }],
      warnings: [{ bundleId: 'b5', kind: 'NO_LONGER_NEEDED', shelterName: 'Kashmere Gate', carrying: 20, usable: 0,
        reroute: [{ needId: 'n3', shelterId: 's2', shelterName: 'Sarai Kale Khan', open: 40, km: 7.6 }] }],
    });
    render(<Harness data={data}><MyRuns route={{ path: '/runs', params: {} }} /></Harness>);
    const alert = screen.getByText('Kashmere Gate changed its request').closest('[role=alert]');
    expect(within(alert).getByText('Kashmere Gate changed its request')).toBeTruthy();
    expect(within(alert).getByText('Sarai Kale Khan')).toBeTruthy();
    expect(within(alert).getByRole('button', { name: 'Delivered here' })).toBeTruthy();
    expect(screen.queryByRole('timer')).toBeNull(); // picked up: no expiry
  });
});

describe('Shelter desk', () => {
  it('recovers inline when someone else saved the request first', async () => {
    localStorage.setItem('blanketrun.shelter', 's1');
    const data = board();
    const fetch = vi.fn().mockResolvedValue(jsonResponse(409, { error: {
      code: 'STALE_NEED', message: 'changed', need: { ...data.needs[0], requested: 75, urgency: 'high', version: 2 },
    } }));
    vi.stubGlobal('fetch', fetch);
    render(<Harness data={data}><ShelterDesk route={{ path: '/shelter', params: {} }} /></Harness>);
    const qty = screen.getByRole('textbox', { name: 'Total needed' });
    await userEvent.clear(qty);
    await userEvent.type(qty, '50');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByText('Someone else saved this request first');
    expect(alert).toBeTruthy();
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ requested: 50, urgency: 'critical', expectedVersion: 1 });
    expect(screen.getByText('75')).toBeTruthy();
  });

  it('validates quantities before sending', async () => {
    localStorage.setItem('blanketrun.shelter', 's1');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    render(<Harness data={board()}><ShelterDesk route={{ path: '/shelter', params: {} }} /></Harness>);
    const qty = screen.getByRole('textbox', { name: 'Total needed' });
    await userEvent.clear(qty);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Onboarding', () => {
  it('shows live figures from the API and validates the name', async () => {
    const data = board();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, data)));
    const onSave = vi.fn();
    render(<ToastProvider><Onboarding onSave={onSave} /></ToastProvider>);
    await screen.findByText('80');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter at least 2 characters/)).toBeTruthy();
    expect(screen.getByLabelText('Your first name').getAttribute('aria-invalid')).toBe('true');
    await userEvent.type(screen.getByLabelText('Your first name'), 'Asha');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onSave).toHaveBeenCalledWith('Asha');
  });

  it('is honest when live figures are unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    render(<ToastProvider><Onboarding onSave={vi.fn()} /></ToastProvider>);
    await act(async () => { await new Promise((r) => setTimeout(r, 2000)); });
    expect(screen.getByText(/Live figures are unavailable/)).toBeTruthy();
  });
});
