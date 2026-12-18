import { useMemo, useState } from 'react';
import { CheckCircle2, Database, FlaskConical, Play, ShieldCheck, Undo2, XCircle } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { timedRequest, api } from '../../lib/api.js';
import { byId } from '../../lib/domain.js';
import { clock } from '../../lib/format.js';
import { Button, EmptyState, Field, Panel, Stepper } from '../../ui/primitives.jsx';

// The exact expressions sent to DynamoDB by the claim handler (backend/src/service.js).
const CONDITION = `ConditionExpression:
  attribute_exists(pk) AND (
    #s = :avail
    OR (#s = :claimed AND leaseUntil < :now)
    OR (#s = :claimed AND claimedBy = :me
        AND claimId = :cid)
  )
  [AND itemType = :type  when a need is given]

UpdateExpression:
  SET #s = :claimed, claimedBy = :me,
      claimId = :cid, leaseUntil = :lease,
      version = version + :one, ...`;

export function RaceLab({ route }) {
  const { data, refresh, online } = useOps();
  const points = byId(data.points);
  const available = data.bundles.filter((b) => b.status === 'AVAILABLE');
  const [bundleId, setBundleId] = useState(available[0]?.id);
  const [n, setN] = useState('10');
  const [result, setResult] = useState(null);
  const [running, setRunning] = useState(false);
  const [resetting, setResetting] = useState(false);

  const selected = data.bundles.find((b) => b.id === bundleId) || available[0];
  const count = Math.min(50, Math.max(2, Number(n) || 2));
  const canRun = online && !running && selected?.status === 'AVAILABLE';

  async function race() {
    setRunning(true);
    setResult(null);
    const stamp = Math.random().toString(36).slice(2, 7);
    const racers = Array.from({ length: count }, (_, i) => ({ id: `racer-${stamp}-${i}`, name: `Racer ${String(i + 1).padStart(2, '0')}` }));
    const target = selected;
    // All requests are created in the same tick; each records its own
    // send/receive time. Nothing is simulated.
    const outcomes = await Promise.all(racers.map((r) => timedRequest('POST', `/bundles/${target.id}/claim`, { claimId: `${r.id}-c` }, { as: r })));
    const t0 = Math.min(...outcomes.map((o) => o.sentAt));
    const rows = outcomes.map((o, i) => ({
      racer: racers[i],
      status: o.status,
      code: o.status === 200 ? 'CLAIMED' : o.data?.error?.code || `HTTP_${o.status}`,
      message: o.status === 200 ? `Claim accepted · lease until ${clock(o.data.bundle?.leaseUntil)}` : o.data?.error?.message,
      start: o.sentAt - t0,
      end: o.receivedAt - t0,
      ms: Math.round(o.receivedAt - o.sentAt),
    })).sort((a, b) => a.end - b.end);
    setResult({ rows, bundle: target, winner: racers[outcomes.findIndex((o) => o.status === 200)] || null, at: Date.now() });
    setRunning(false);
    refresh({ force: true });
  }

  async function reset() {
    if (!result?.winner) return setResult(null);
    setResetting(true);
    try {
      await api('POST', `/bundles/${result.bundle.id}/release`, null, { as: result.winner });
    } catch {
      /* already released or lease lapsed; the refresh shows the truth */
    }
    setResetting(false);
    setResult(null);
    refresh({ force: true });
  }

  const stats = useMemo(() => {
    if (!result) return null;
    const ok = result.rows.filter((r) => r.status === 200).length;
    const conflicts = result.rows.filter((r) => r.status === 409).length;
    const other = result.rows.length - ok - conflicts;
    const ms = result.rows.map((r) => r.ms).sort((a, b) => a - b);
    return { ok, conflicts, other, doubles: Math.max(0, ok - 1), min: ms[0], median: ms[Math.floor(ms.length / 2)], max: ms[ms.length - 1], span: Math.max(...result.rows.map((r) => r.end)) };
  }, [result]);

  return (
    <>
      <PageHeader route={route} description="Fire many simultaneous claims at one bundle, from different volunteers, and watch the server accept exactly one. This uses the live API and database." />

      <div className="grid-2-1">
        <div className="stack-6">
          <Panel title="Run a race">
            <div className="race-controls">
              <Field label="Bundle">
                {(p) => (
                  <select {...p} className="input select" value={selected?.id || ''} onChange={(e) => { setBundleId(e.target.value); setResult(null); }} disabled={running || !!result}>
                    {available.length === 0 && <option value="">No available bundles</option>}
                    {available.map((b) => <option key={b.id} value={b.id}>{b.qty} {data.itemTypes[b.itemType].toLowerCase()} · {points[b.pointId]?.name}</option>)}
                  </select>
                )}
              </Field>
              <Field label="Simultaneous volunteers" hint="2 to 50">
                {(p) => <Stepper {...p} label="volunteers" min={2} max={50} value={n} onChange={setN} disabled={running || !!result} />}
              </Field>
              <div className="race-run">
                {!result ? (
                  <Button variant="primary" size="lg" icon={Play} loading={running} disabled={!canRun} onClick={race}>Fire {count} claims at once</Button>
                ) : (
                  <Button size="lg" icon={Undo2} loading={resetting} onClick={reset}>Release and run again</Button>
                )}
              </div>
            </div>
          </Panel>

          {!result ? (
            <Panel>
              <EmptyState icon={FlaskConical} title={running ? 'Requests in flight…' : 'No race run yet'}>
                {running ? 'Waiting for every response.' : 'Pick a bundle and fire. Each simulated volunteer has its own identity and claim ID, exactly like separate phones.'}
              </EmptyState>
            </Panel>
          ) : (
            <Panel
              title="Result"
              description={`${result.rows.length} requests for ${result.bundle.qty} ${data.itemTypes[result.bundle.itemType].toLowerCase()} · ordered by arrival · times measured in this browser (round trip, including network)`}
              flush
            >
              <dl className="race-stats">
                <div className="rs-ok"><dt>Accepted</dt><dd className="num">{stats.ok}</dd></div>
                <div className="rs-no"><dt>Rejected (409)</dt><dd className="num">{stats.conflicts}</dd></div>
                <div className={stats.doubles ? 'rs-bad' : 'rs-zero'}><dt>Double bookings</dt><dd className="num">{stats.doubles}</dd></div>
                <div><dt>Round trip min / median / max</dt><dd className="num">{stats.min} / {stats.median} / {stats.max} ms</dd></div>
              </dl>
              {stats.other > 0 && <p className="callout callout-warning mx-4">{stats.other} request(s) failed for other reasons (network or server). They are shown below as-is.</p>}
              <ol className="waterfall" aria-label="Requests, in order of response">
                {result.rows.map((r, i) => {
                  const won = r.status === 200;
                  return (
                    <li key={r.racer.id} className={`wf-row ${won ? 'wf-won' : r.status === 409 ? 'wf-lost' : 'wf-err'}`}>
                      <span className="wf-rank num" aria-hidden>{i + 1}</span>
                      <span className="wf-name">{r.racer.name}</span>
                      <span className="wf-track" aria-hidden>
                        <span className="wf-bar" style={{ left: `${(r.start / stats.span) * 100}%`, width: `${Math.max(1.5, ((r.end - r.start) / stats.span) * 100)}%`, animationDelay: `${i * 18}ms` }} />
                      </span>
                      <span className="wf-out">
                        {won ? <CheckCircle2 size={14} aria-hidden /> : <XCircle size={14} aria-hidden />}
                        <span className="num">{r.status || 'ERR'}</span>
                        <span className="wf-code">{won ? 'claimed' : r.code === 'ALREADY_CLAIMED' ? 'already claimed' : r.code}</span>
                      </span>
                      <span className="wf-ms num">{r.ms} ms</span>
                      <span className="sr-only">{r.message}</span>
                    </li>
                  );
                })}
              </ol>
              {result.winner && (
                <p className="race-winner">
                  <ShieldCheck size={15} aria-hidden />
                  <span><b>{result.winner.name}</b> holds the bundle. The other {stats.conflicts} each got <code>409 ALREADY_CLAIMED</code> with the next best bundles to try instead.</span>
                </p>
              )}
            </Panel>
          )}
        </div>

        <Panel title="How the server decides" className="race-explain">
          <p className="text-sm">Every claim is <b>one conditional write</b> to the bundle’s record in DynamoDB. The database checks the condition and applies the update as a single step for that record, so two claims can never both see “available”.</p>
          <pre className="code"><code>{CONDITION}</code></pre>
          <ol className="explain-steps">
            <li><Database size={14} aria-hidden /><span>All {count} requests leave this browser in the same instant.</span></li>
            <li><CheckCircle2 size={14} aria-hidden /><span>The first write to be applied finds <code>status = AVAILABLE</code> and succeeds.</span></li>
            <li><XCircle size={14} aria-hidden /><span>Every later write finds <code>CLAIMED</code>, fails the condition and returns <code>409</code>, with alternatives.</span></li>
          </ol>
          <p className="text-xs muted">No locks, queues or transactions. A retried request with the same claim ID is recognised as the same claim, so a dropped connection never turns into a false conflict. Race claims appear in the activity log like real ones.</p>
        </Panel>
      </div>
    </>
  );
}
