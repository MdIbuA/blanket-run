import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, getVolunteer, newClaimId, saveVolunteer } from './api.js';
import { bestNeedFor, byId, clock } from './lib.js';
import { NameGate, Stats, MyRuns, NeedsBoard, PointsBoard, Feed, ConflictModal } from './volunteer.jsx';
import { ShelterDesk, DonationDesk, RaceLab } from './desks.jsx';

const POLL_MS = 4000;
const TABS = [
  ['volunteer', 'Volunteer'],
  ['shelter', 'Shelter desk'],
  ['donation', 'Donation desk'],
  ['race', 'Race test'],
];

export default function App() {
  const [volunteer, setVolunteer] = useState(getVolunteer);
  const [state, setState] = useState(null);
  const [offline, setOffline] = useState(false);
  const [tab, setTab] = useState('volunteer');
  const [toasts, setToasts] = useState([]);
  const [conflict, setConflict] = useState(null);
  const [busy, setBusy] = useState(null); // id of the bundle being acted on
  const offset = useRef(0); // server clock minus local clock

  const toast = useCallback((text, kind = 'info') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const s = await api('GET', '/state', null, { retries: 0 });
      offset.current = s.serverTime - Date.now();
      setState(s);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), POLL_MS);
    return () => clearInterval(t);
  }, [refresh, volunteer]);

  const now = () => Date.now() + offset.current;

  async function act(bundleId, fn) {
    setBusy(bundleId);
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      toast(e.message, 'error');
    } finally {
      setBusy(null);
      refresh();
    }
  }

  async function claim(bundle, needId) {
    const need = needId ? state.needs.find((n) => n.id === needId) : bestNeedFor(bundle, state);
    setBusy(bundle.id);
    try {
      // One claimId per tap: if the network drops and api() retries, the
      // server recognises the same claim instead of reporting a conflict.
      await api('POST', `/bundles/${bundle.id}/claim`, { claimId: newClaimId(), needId: need?.id });
      const point = state.points.find((p) => p.id === bundle.pointId);
      const shelter = need && byId(state.shelters)[need.shelterId];
      toast(`Claimed. Pick up at ${point?.name} by ${clock(now() + 90 * 60e3)}${shelter ? `, then take it to ${shelter.name}` : ''}.`, 'success');
      setConflict(null);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === 'ALREADY_CLAIMED' || e.code === 'ALREADY_DELIVERED') setConflict({ ...e.details, needId: need?.id });
      else toast(e.message, 'error');
    } finally {
      setBusy(null);
      refresh();
    }
  }

  const actions = {
    claim,
    release: (b) => act(b.id, async () => { await api('POST', `/bundles/${b.id}/release`); toast('Put back in the pool for someone else.'); }),
    pickup: (b) => act(b.id, async () => { await api('POST', `/bundles/${b.id}/pickup`); toast('Picked up. Drive safe in the fog.', 'success'); }),
    deliver: (b, shelterId) => act(b.id, async () => {
      await api('POST', `/bundles/${b.id}/deliver`, { shelterId });
      toast('Delivered. Someone sleeps warmer tonight.', 'success');
    }),
  };

  if (!volunteer) return <NameGate onSave={(n) => setVolunteer(saveVolunteer(n))} />;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>❄</span>
          <div>
            <h1>Blanket Run</h1>
            <p>Donated winter wear, to the shelters that asked for it</p>
          </div>
        </div>
        <div className="top-right">
          <span className={`live ${offline ? 'off' : ''}`}>{offline ? 'Reconnecting…' : 'Live'}</span>
          <button className="chip" onClick={() => { const n = prompt('Your name', volunteer.name); if (n?.trim()) setVolunteer(saveVolunteer(n)); }}>
            {volunteer.name} ✎
          </button>
        </div>
      </header>

      <nav className="tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>

      {!state ? (
        <div className="loading">{offline ? 'Cannot reach the server.' : 'Loading tonight’s board…'}</div>
      ) : (
        <main>
          <Stats stats={state.stats} />
          {tab === 'volunteer' && (
            <>
              <MyRuns state={state} now={now} busy={busy} actions={actions} />
              <div className="grid">
                <NeedsBoard state={state} busy={busy} onClaim={claim} />
                <div className="stack">
                  <PointsBoard state={state} busy={busy} onClaim={claim} volunteer={volunteer} />
                  <Feed events={state.events} now={now} />
                </div>
              </div>
            </>
          )}
          {tab === 'shelter' && <ShelterDesk state={state} refresh={refresh} toast={toast} now={now} />}
          {tab === 'donation' && <DonationDesk state={state} refresh={refresh} toast={toast} />}
          {tab === 'race' && <RaceLab state={state} refresh={refresh} />}
        </main>
      )}

      {conflict && <ConflictModal conflict={conflict} state={state} busy={busy} onClaim={claim} onClose={() => setConflict(null)} />}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
      <footer>Built on AWS: API Gateway → Lambda → DynamoDB conditional writes · Served by CloudFront</footer>
    </div>
  );
}
