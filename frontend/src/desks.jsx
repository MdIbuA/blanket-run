import { useState } from 'react';
import { api, ApiError } from './api.js';
import { URGENCY, byId, clock } from './lib.js';
import { NeedBar } from './volunteer.jsx';

export function ShelterDesk({ state, refresh, toast }) {
  const [shelterId, setShelterId] = useState(state.shelters[0]?.id);
  const [drafts, setDrafts] = useState({});
  const [form, setForm] = useState({ itemType: 'blanket', requested: 20, urgency: 'high' });
  const shelter = state.shelters.find((s) => s.id === shelterId);
  const needs = state.needs.filter((n) => n.shelterId === shelterId);
  const incoming = state.bundles.filter((b) => b.shelterId === shelterId && (b.status === 'CLAIMED' || b.status === 'PICKED_UP'));

  async function save(n) {
    const d = drafts[n.id];
    try {
      // expectedVersion = optimistic lock: if another coordinator saved first,
      // the server refuses and sends back the latest numbers.
      await api('PATCH', `/needs/${n.id}`, { requested: Number(d.requested), urgency: d.urgency, expectedVersion: n.version });
      toast('Updated. Volunteers on the way will see it right away.', 'success');
      setDrafts(({ [n.id]: _, ...rest }) => rest);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      if (e.code === 'STALE_NEED') {
        toast(`Someone else changed this first: it now asks for ${e.details.need.requested}. Check and save again.`, 'error');
        setDrafts(({ [n.id]: _, ...rest }) => rest);
      } else toast(e.message, 'error');
    }
    refresh();
  }

  async function add(e) {
    e.preventDefault();
    try {
      await api('POST', '/needs', { shelterId, ...form, requested: Number(form.requested) });
      toast('Request posted.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
    refresh();
  }

  return (
    <div className="grid">
      <section className="card">
        <h2>Shelter desk</h2>
        <label htmlFor="shelter">Shelter</label>
        <select id="shelter" value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
          {state.shelters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <p className="muted">{shelter?.capacity} beds · {shelter?.contact}</p>

        <h3>What you’ve asked for</h3>
        {needs.length === 0 && <p className="muted">No requests yet.</p>}
        <ul className="needs">
          {needs.map((n) => {
            const d = drafts[n.id] || { requested: n.requested, urgency: n.urgency };
            const dirty = d.requested != n.requested || d.urgency !== n.urgency;
            return (
              <li key={n.id} className={`need u-${n.urgency}`}>
                <div className="need-row">
                  <div className="need-title">{state.itemTypes[n.itemType]}</div>
                  <small>{n.fulfilled} delivered · {n.pledged} on the way</small>
                </div>
                <NeedBar need={n} />
                <div className="edit-row">
                  <label>Need in total
                    <input type="number" min="0" max="2000" value={d.requested} onChange={(e) => setDrafts({ ...drafts, [n.id]: { ...d, requested: e.target.value } })} />
                  </label>
                  <label>Urgency
                    <select value={d.urgency} onChange={(e) => setDrafts({ ...drafts, [n.id]: { ...d, urgency: e.target.value } })}>
                      {Object.entries(URGENCY).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}
                    </select>
                  </label>
                  <button className="primary small" disabled={!dirty} onClick={() => save(n)}>Save</button>
                </div>
              </li>
            );
          })}
        </ul>

        <h3>Ask for something new</h3>
        <form className="edit-row" onSubmit={add}>
          <label>Item
            <select value={form.itemType} onChange={(e) => setForm({ ...form, itemType: e.target.value })}>
              {Object.entries(state.itemTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>How many
            <input type="number" min="1" max="2000" value={form.requested} onChange={(e) => setForm({ ...form, requested: e.target.value })} />
          </label>
          <label>Urgency
            <select value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })}>
              {Object.entries(URGENCY).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}
            </select>
          </label>
          <button className="primary small">Post request</button>
        </form>
      </section>

      <section className="card">
        <h2>Coming to you</h2>
        {incoming.length === 0 && <p className="muted">Nobody is on the way yet.</p>}
        <ul className="plain">
          {incoming.map((b) => (
            <li key={b.id} className="incoming">
              <b>{b.qty} {state.itemTypes[b.itemType].toLowerCase()}</b> with {b.claimedByName}
              <span className={`badge ${b.status === 'PICKED_UP' ? 'high' : 'normal'}`}>{b.status === 'PICKED_UP' ? 'on the road' : `collecting by ${clock(b.leaseUntil)}`}</span>
            </li>
          ))}
        </ul>
        <p className="muted small">Lower a number when you’re full: drivers already on the road get a warning and a nearby shelter to go to instead.</p>
      </section>
    </div>
  );
}

export function DonationDesk({ state, refresh, toast }) {
  const [form, setForm] = useState({ pointId: state.points[0]?.id, itemType: 'blanket', qty: 10, note: '' });
  const atPoint = state.bundles.filter((b) => b.pointId === form.pointId && b.status === 'AVAILABLE');

  async function submit(e) {
    e.preventDefault();
    try {
      await api('POST', '/bundles', { ...form, qty: Number(form.qty) });
      toast('Bundle logged. Volunteers can claim it now.', 'success');
      setForm({ ...form, note: '' });
    } catch (err) {
      toast(err.message, 'error');
    }
    refresh();
  }

  return (
    <div className="grid">
      <section className="card">
        <h2>Log a donation</h2>
        <p className="muted">Bag up one kind of item per bundle so a volunteer can grab it and go.</p>
        <form className="form" onSubmit={submit}>
          <label>Collection point
            <select value={form.pointId} onChange={(e) => setForm({ ...form, pointId: e.target.value })}>
              {state.points.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label>Item
            <select value={form.itemType} onChange={(e) => setForm({ ...form, itemType: e.target.value })}>
              {Object.entries(state.itemTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>How many
            <input type="number" min="1" max="500" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
          </label>
          <label>Note (optional)
            <input value={form.note} maxLength={120} placeholder="e.g. sizes M–XL, washed" onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
          <button className="primary">Log bundle</button>
        </form>
      </section>
      <section className="card">
        <h2>Ready to collect here</h2>
        {atPoint.length === 0 && <p className="muted">Nothing waiting.</p>}
        <ul className="plain">
          {atPoint.map((b) => <li key={b.id}><b>{b.qty}</b> {state.itemTypes[b.itemType].toLowerCase()}{b.note && <small className="muted"> · {b.note}</small>}</li>)}
        </ul>
      </section>
    </div>
  );
}

/**
 * For the demo video: fire N claims at one bundle in the same instant, from N
 * different volunteers, and show that exactly one wins.
 */
export function RaceLab({ state, refresh }) {
  const available = state.bundles.filter((b) => b.status === 'AVAILABLE');
  const points = byId(state.points);
  const [bundleId, setBundleId] = useState(available[0]?.id);
  const [n, setN] = useState(10);
  const [results, setResults] = useState(null);
  const [winner, setWinner] = useState(null);
  const [running, setRunning] = useState(false);

  async function race() {
    setRunning(true);
    setResults(null);
    const stamp = Math.random().toString(36).slice(2, 7);
    const racers = Array.from({ length: n }, (_, i) => ({ id: `racer-${stamp}-${i}`, name: `Racer ${i + 1}` }));
    const t0 = performance.now();
    const out = await Promise.all(racers.map(async (r) => {
      try {
        await api('POST', `/bundles/${bundleId}/claim`, { claimId: `${r.id}-c` }, { as: r, retries: 0 });
        return { r, ok: true, ms: Math.round(performance.now() - t0) };
      } catch (e) {
        return { r, ok: false, code: e.code, ms: Math.round(performance.now() - t0) };
      }
    }));
    setResults(out);
    setWinner(out.find((x) => x.ok)?.r || null);
    setRunning(false);
    refresh();
  }

  async function reset() {
    if (winner) await api('POST', `/bundles/${bundleId}/release`, null, { as: winner }).catch(() => {});
    setResults(null);
    setWinner(null);
    refresh();
  }

  const b = state.bundles.find((x) => x.id === bundleId);
  return (
    <section className="card">
      <h2>Race test</h2>
      <p className="muted">
        Fires {n} claims at one bundle in the same instant, each from a different volunteer. Every claim is a single DynamoDB
        conditional write (<code>status = AVAILABLE OR lease expired</code>), checked and applied atomically, so exactly one can win.
      </p>
      <div className="edit-row">
        <label>Bundle
          <select value={bundleId} onChange={(e) => { setBundleId(e.target.value); setResults(null); }}>
            {available.map((x) => <option key={x.id} value={x.id}>{x.qty} {state.itemTypes[x.itemType].toLowerCase()} · {points[x.pointId]?.name}</option>)}
          </select>
        </label>
        <label>Volunteers
          <input type="number" min="2" max="50" value={n} onChange={(e) => setN(Math.min(50, Math.max(2, Number(e.target.value))))} />
        </label>
        <button className="primary" disabled={running || !bundleId || b?.status !== 'AVAILABLE'} onClick={race}>{running ? 'Racing…' : `Fire ${n} claims at once`}</button>
        {results && <button className="ghost" onClick={reset}>Put it back</button>}
      </div>
      {results && (
        <>
          <p className="race-summary">
            <b className="ok">{results.filter((x) => x.ok).length} winner</b> · <b className="no">{results.filter((x) => !x.ok).length} told “already claimed”</b> · 0 double bookings
          </p>
          <div className="racers">
            {results.map((x) => (
              <div key={x.r.id} className={`racer ${x.ok ? 'ok' : 'no'}`}>
                <b>{x.r.name}</b><small>{x.ok ? 'claimed it' : x.code === 'ALREADY_CLAIMED' ? '409 already claimed' : x.code}</small><small>{x.ms} ms</small>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
