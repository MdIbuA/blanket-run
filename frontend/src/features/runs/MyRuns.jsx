import { AlertTriangle, ArrowRight, Check, CheckCircle2, Clock, History, MapPin, Navigation, Route, Truck, Undo2 } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { BundleStatus, Button, EmptyState, ItemTag, Panel } from '../../ui/primitives.jsx';
import { byId, km, mapsUrl } from '../../lib/domain.js';
import { clock, countdown, timeAgo } from '../../lib/format.js';
import { useNow } from '../../hooks/misc.js';

const LEASE_MS = 90 * 60 * 1000;
const WARN_MS = 15 * 60 * 1000;

function Place({ kind, place, extra, distance }) {
  const url = mapsUrl(place);
  return (
    <div className="place">
      <span className="place-kind">{kind}</span>
      <p className="place-name">{place?.name || 'Shelter not set'}</p>
      <p className="place-meta">{extra}{distance != null && <span className="num"> · {distance} km</span>}</p>
      {url && (
        <a className="place-map" href={url} target="_blank" rel="noreferrer">
          <Navigation size={13} aria-hidden /> Navigate<span className="sr-only"> to {place.name} (opens maps)</span>
        </a>
      )}
    </div>
  );
}

function Lease({ until, now }) {
  const left = until - now;
  const pct = Math.max(0, Math.min(100, (left / LEASE_MS) * 100));
  const low = left < WARN_MS;
  return (
    <div className={`lease${low ? ' lease-low' : ''}`}>
      <div className="lease-top">
        <span className="lease-label">{low ? <AlertTriangle size={14} aria-hidden /> : <Clock size={14} aria-hidden />} Held for you</span>
        <span className="lease-time num" role="timer" aria-live="off">{countdown(until, now)}</span>
      </div>
      <div className="lease-track" aria-hidden><span style={{ width: `${pct}%` }} /></div>
      <p className="lease-note">{low ? `Pick up by ${clock(until)} or it returns to the pool.` : `Until ${clock(until)}. After pickup it no longer expires.`}</p>
    </div>
  );
}

function RunCard({ b, warning, now }) {
  const { data, pickup, release, deliver, isPending, online } = useOps();
  const points = byId(data.points);
  const shelters = byId(data.shelters);
  const point = points[b.pointId];
  const shelter = shelters[b.shelterId];
  const picked = b.status === 'PICKED_UP';
  const busy = isPending(`bundle:${b.id}`);
  const label = data.itemTypes[b.itemType].toLowerCase();

  return (
    <article className={`run${warning ? ' run-warn' : ''}`} aria-labelledby={`run-${b.id}`}>
      <header className="run-head">
        <h3 id={`run-${b.id}`} className="run-title"><span className="num">{b.qty}</span> {label}</h3>
        <BundleStatus status={b.status}>{picked ? 'In transit' : 'Claimed'}</BundleStatus>
      </header>

      <ol className="stepper-track" aria-label="Progress">
        <li className="done"><Check size={12} aria-hidden /><span>Claimed{b.claimedAt ? ` ${clock(b.claimedAt)}` : ''}</span></li>
        <li className={picked ? 'done' : 'current'}>{picked ? <Check size={12} aria-hidden /> : <span className="dot" aria-hidden />}<span>Picked up{b.pickedUpAt ? ` ${clock(b.pickedUpAt)}` : ''}</span></li>
        <li className={picked ? 'current' : ''}><span className="dot" aria-hidden /><span>Delivered</span></li>
      </ol>

      {!picked && b.leaseUntil && <Lease until={b.leaseUntil} now={now} />}

      <div className="places">
        <Place kind="Pick up" place={point} extra={`${point?.area} · open ${point?.hours}`} />
        <Route size={16} className="places-arrow" aria-hidden />
        <Place kind="Deliver to" place={shelter} extra={shelter?.contact} distance={km(point, shelter)} />
      </div>
      {b.note && <p className="run-note">Donor note: {b.note}</p>}

      {warning && (
        <div className="callout callout-warning" role="alert">
          <AlertTriangle size={16} aria-hidden />
          <div>
            <p className="callout-title">{warning.shelterName} changed its request</p>
            <p>{warning.kind === 'NO_LONGER_NEEDED' ? `It no longer needs these ${warning.carrying}.` : `It can now use ${warning.usable} of your ${warning.carrying}.`} Volunteers who claimed before you keep their slot.</p>
            {warning.reroute.length > 0 ? (
              <>
                <p className="callout-sub">{picked ? 'Deliver to one of these instead:' : 'These shelters still need them. You can reroute once you’ve picked up.'}</p>
                <ul className="reroutes">
                  {warning.reroute.map((r) => (
                    <li key={r.needId}>
                      <div>
                        <p className="reroute-name">{r.shelterName}</p>
                        <p className="muted text-xs num">needs {r.open} · {r.km} km from {warning.shelterName}</p>
                      </div>
                      {picked && (
                        <Button size="sm" variant="secondary" loading={busy} disabled={!online} onClick={() => deliver(b, r.shelterId)}>
                          Delivered here
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : <p className="callout-sub">No other shelter needs this item right now. Deliver as planned; the shelter can pass on any surplus.</p>}
          </div>
        </div>
      )}

      <footer className="run-actions">
        {!picked ? (
          <>
            <Button variant="primary" size="lg" icon={Truck} loading={busy} disabled={!online} onClick={() => pickup(b)} block>I’ve picked it up</Button>
            <Button variant="ghost" icon={Undo2} disabled={busy || !online} onClick={() => release(b)}>Can’t make it, release</Button>
          </>
        ) : (
          <Button variant="primary" size="lg" icon={CheckCircle2} loading={busy} disabled={!online || !shelter} onClick={() => deliver(b)} block>
            Delivered to {shelter?.name}
          </Button>
        )}
      </footer>
    </article>
  );
}

export function MyRuns({ route }) {
  const { data, serverNow, navigate } = useOps();
  const now = useNow(1000, data.myRuns.length > 0) && serverNow();
  const warnings = Object.fromEntries(data.warnings.map((w) => [w.bundleId, w]));
  const shelters = byId(data.shelters);
  const history = data.myHistory || [];
  const runs = [...data.myRuns].sort((a, b) => (a.status === 'PICKED_UP' ? -1 : 1) - (b.status === 'PICKED_UP' ? -1 : 1) || (a.leaseUntil ?? 0) - (b.leaseUntil ?? 0));

  return (
    <>
      <PageHeader route={route} description="Bundles you’ve claimed, in the order to handle them. Each step is confirmed by the server before it shows here." />
      {runs.length === 0 ? (
        <Panel>
          <EmptyState icon={Route} title="No active runs" action={<Button variant="primary" iconRight={ArrowRight} onClick={() => navigate('/needs')}>Find a need</Button>}>
            Claim a bundle from the needs board. It’s held for you for 90 minutes while you go and collect it.
          </EmptyState>
        </Panel>
      ) : (
        <section className="runs" aria-label="Active runs">
          {runs.map((b) => <RunCard key={b.id} b={b} warning={warnings[b.id]} now={now} />)}
        </section>
      )}

      <Panel title="Delivered by you" description={history.length ? 'Your most recent 20 deliveries.' : undefined} flush className="mt-6">
        {history.length === 0 ? (
          <EmptyState icon={History} title="No deliveries yet">Completed deliveries appear here.</EmptyState>
        ) : (
          <ul className="rows">
            {history.map((b) => (
              <li key={b.id} className="row">
                <div className="row-main">
                  <p className="row-title"><ItemTag type={b.itemType} qty={b.qty} label={data.itemTypes[b.itemType].toLowerCase()} /></p>
                  <p className="row-sub"><MapPin size={13} aria-hidden /> {shelters[b.shelterId]?.name}</p>
                </div>
                <div className="row-figure">
                  <BundleStatus status="DELIVERED" />
                  <p className="figure-label num">{clock(b.deliveredAt)} · {timeAgo(b.deliveredAt, serverNow())}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
