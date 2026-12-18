import { useState } from 'react';
import { api } from './api.js';
import { URGENCY, byId, clock, km, timeAgo } from './lib.js';

export function NameGate({ onSave }) {
  const [name, setName] = useState('');
  return (
    <div className="gate">
      <form className="card gate-card" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name); }}>
        <span className="logo big" aria-hidden>❄</span>
        <h1>Blanket Run</h1>
        <p>Pick up donated blankets and jackets and take them to the night shelters that asked for them. Every claim is yours alone, so two volunteers never drive to the same bag.</p>
        <label htmlFor="name">Your first name</label>
        <input id="name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Priya" maxLength={30} />
        <button className="primary" disabled={!name.trim()}>Start volunteering</button>
      </form>
    </div>
  );
}

export function Stats({ stats }) {
  const tiles = [
    ['Still needed tonight', stats.itemsStillNeeded, 'warm'],
    ['In stock at points', stats.itemsInStock, ''],
    ['On the road', stats.itemsEnRoute, 'amber'],
    ['Delivered', stats.itemsDelivered, 'green'],
  ];
  return (
    <section className="stats">
      {tiles.map(([label, value, tone]) => (
        <div key={label} className={`stat ${tone}`}>
          <div className="value">{value}</div>
          <div className="label">{label}</div>
        </div>
      ))}
    </section>
  );
}

const Item = ({ type, qty, types }) => (
  <span className={`item t-${type}`}>{qty != null && <b>{qty}</b>} {types[type]?.toLowerCase()}</span>
);

export function NeedBar({ need }) {
  const total = Math.max(need.requested, need.fulfilled + need.pledged, 1);
  const pct = (v) => `${(v / total) * 100}%`;
  return (
    <div className="bar" role="img" aria-label={`${need.fulfilled} delivered, ${need.pledged} on the way, ${need.open} still needed, of ${need.requested}`}>
      <span className="seg done" style={{ width: pct(need.fulfilled) }} />
      <span className="seg road" style={{ width: pct(need.pledged) }} />
    </div>
  );
}

export function MyRuns({ state, now, busy, actions }) {
  const points = byId(state.points);
  const shelters = byId(state.shelters);
  const warnings = Object.fromEntries(state.warnings.map((w) => [w.bundleId, w]));
  if (!state.myRuns.length) {
    return (
      <section className="card empty-run">
        <h2>Your run</h2>
        <p>Nothing claimed yet. Pick a shelter that needs something below, then claim the closest bundle.</p>
      </section>
    );
  }
  return (
    <section className="card runs">
      <h2>Your run</h2>
      {state.myRuns.map((b) => {
        const point = points[b.pointId];
        const shelter = shelters[b.shelterId];
        const w = warnings[b.id];
        const minsLeft = b.leaseUntil ? Math.max(0, Math.round((b.leaseUntil - now()) / 60000)) : null;
        const step = b.status === 'CLAIMED' ? 1 : 2;
        return (
          <article key={b.id} className={`run ${w ? 'has-warning' : ''}`}>
            <div className="run-head">
              <Item type={b.itemType} qty={b.qty} types={state.itemTypes} />
              {b.status === 'CLAIMED' && <span className={`lease ${minsLeft < 20 ? 'low' : ''}`}>held for you · {minsLeft} min</span>}
            </div>
            <ol className="steps">
              <li className={step >= 1 ? 'on' : ''}>Pick up at <b>{point?.name}</b><small>{point?.hours}</small></li>
              <li className={step >= 2 ? 'on' : ''}>Drop at <b>{shelter?.name || 'a shelter'}</b>{shelter && <small>{km(point, shelter)} km · {shelter.contact}</small>}</li>
            </ol>

            {w && (
              <div className="warning" role="alert">
                <b>{w.shelterName} changed its request.</b>{' '}
                {w.kind === 'NO_LONGER_NEEDED' ? `It no longer needs these ${w.carrying}.` : `It can now use ${w.usable} of your ${w.carrying}.`}
                {w.reroute.length > 0 && (
                  <div className="reroute">
                    <span>{b.status === 'PICKED_UP' ? 'Take them here instead:' : 'Once picked up, these shelters still need them:'}</span>
                    {w.reroute.map((r) => (
                      <button key={r.needId} className="ghost" disabled={b.status !== 'PICKED_UP' || busy === b.id} onClick={() => actions.deliver(b, r.shelterId)}>
                        {r.shelterName} · needs {r.open} · {r.km} km {b.status === 'PICKED_UP' && '→ delivered here'}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="run-actions">
              {b.status === 'CLAIMED' && (
                <>
                  <button className="primary" disabled={busy === b.id} onClick={() => actions.pickup(b)}>I’ve picked it up</button>
                  <button className="ghost" disabled={busy === b.id} onClick={() => actions.release(b)}>Can’t make it, release</button>
                </>
              )}
              {b.status === 'PICKED_UP' && (
                <button className="primary" disabled={busy === b.id || !shelter} onClick={() => actions.deliver(b)}>Delivered to {shelter?.name}</button>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}

export function NeedsBoard({ state, busy, onClaim }) {
  const [openNeed, setOpenNeed] = useState(null);
  const [matches, setMatches] = useState({});
  const shelters = byId(state.shelters);
  const needs = [...state.needs]
    .filter((n) => n.status !== 'FULFILLED')
    .sort((a, b) => (b.open > 0) - (a.open > 0) || URGENCY[b.urgency].weight - URGENCY[a.urgency].weight || b.open - a.open);

  async function toggle(need) {
    if (openNeed === need.id) return setOpenNeed(null);
    setOpenNeed(need.id);
    const res = await api('GET', `/needs/${need.id}/matches`).catch(() => ({ matches: [] }));
    setMatches((m) => ({ ...m, [need.id]: res.matches }));
  }

  return (
    <section className="card">
      <h2>Shelters need</h2>
      <ul className="needs">
        {needs.map((n) => (
          <li key={n.id} className={`need u-${n.urgency}`}>
            <div className="need-row">
              <div>
                <div className="need-title">{shelters[n.shelterId]?.name}</div>
                <Item type={n.itemType} types={state.itemTypes} /> <span className={`badge ${n.urgency}`}>{URGENCY[n.urgency].label}</span>
              </div>
              <div className="need-nums">
                {n.open > 0 ? <><b>{n.open}</b><small>still needed</small></> : <span className="covered">covered</span>}
              </div>
            </div>
            <NeedBar need={n} />
            <div className="need-foot">
              <small>{n.fulfilled} delivered · {n.pledged} on the way · asked for {n.requested}</small>
              {n.open > 0 && <button className="ghost small" aria-expanded={openNeed === n.id} onClick={() => toggle(n)}>{openNeed === n.id ? 'Hide' : 'Find bundles'}</button>}
            </div>
            {openNeed === n.id && (
              <div className="matches">
                {!matches[n.id] ? <small>Finding the closest bundles…</small> : matches[n.id].length === 0 ? (
                  <small>No matching bundles in stock right now.</small>
                ) : matches[n.id].map((m) => (
                  <div key={m.bundle.id} className="match">
                    <div><Item type={m.bundle.itemType} qty={m.bundle.qty} types={state.itemTypes} /> at <b>{m.point?.name}</b> <small>· {m.km} km to shelter</small></div>
                    <button className="primary small" disabled={busy === m.bundle.id} onClick={() => onClaim(m.bundle, n.id)}>Claim</button>
                  </div>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PointsBoard({ state, busy, onClaim, volunteer }) {
  return (
    <section className="card">
      <h2>Collection points</h2>
      {state.points.map((p) => {
        const bundles = state.bundles.filter((b) => b.pointId === p.id && b.status !== 'PICKED_UP');
        return (
          <div key={p.id} className="point">
            <div className="point-head"><b>{p.name}</b><small>{p.area} · {p.hours}</small></div>
            <div className="bundles">
              {bundles.length === 0 && <small className="muted">Empty for now</small>}
              {bundles.map((b) => {
                const mine = b.claimedBy === volunteer.id;
                return b.status === 'AVAILABLE' ? (
                  <button key={b.id} className="bundle free" disabled={busy === b.id} onClick={() => onClaim(b)} title={b.note || 'Claim this bundle'}>
                    <Item type={b.itemType} qty={b.qty} types={state.itemTypes} /><span className="cta">Claim</span>
                  </button>
                ) : (
                  <span key={b.id} className={`bundle taken ${mine ? 'mine' : ''}`}>
                    <Item type={b.itemType} qty={b.qty} types={state.itemTypes} />
                    <small>{mine ? 'yours' : b.claimedByName} · until {clock(b.leaseUntil)}</small>
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function Feed({ events, now }) {
  return (
    <section className="card feed">
      <h2>Tonight’s activity</h2>
      <ul>
        {events.slice(0, 12).map((e) => (
          <li key={e.sk || `${e.at}${e.message}`} className={`ev ${e.type}`}>
            <span>{e.message}</span><small>{timeAgo(e.at, now())}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ConflictModal({ conflict, state, busy, onClaim, onClose }) {
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-labelledby="conflict-title" onClick={onClose}>
      <div className="card modal" onClick={(e) => e.stopPropagation()}>
        <h2 id="conflict-title">Someone got there first</h2>
        <p>{conflict.message}. No one makes a wasted trip: it is theirs now.</p>
        {conflict.alternatives?.length > 0 ? (
          <>
            <h3>Next best bundles</h3>
            {conflict.alternatives.map((a) => (
              <div key={a.bundle.id} className="match">
                <div><Item type={a.bundle.itemType} qty={a.bundle.qty} types={state.itemTypes} /> at <b>{a.point?.name}</b>{a.km != null && <small> · {a.km} km</small>}</div>
                <button className="primary small" disabled={busy === a.bundle.id} onClick={() => onClaim(a.bundle, conflict.needId)}>Claim this</button>
              </div>
            ))}
          </>
        ) : <p className="muted">No other bundles of this type are in stock right now.</p>}
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
