import { useEffect, useState } from 'react';
import { AlertTriangle, Bed, Inbox, Plus, RotateCcw, Save, Truck } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { BundleStatus, Button, CoverageBar, CoverageLegend, EmptyState, Field, ItemTag, Panel, Stepper, UrgencyBadge } from '../../ui/primitives.jsx';
import { URGENCY } from '../../lib/domain.js';
import { clock } from '../../lib/format.js';
import { CoordinatorBadge, CoordinatorGate, allowedFor } from '../coordinator.jsx';

const SHELTER_KEY = 'blanketrun.shelter';

function validQty(v, min) {
  if (v === '' || v == null) return 'Enter a number.';
  const n = Number(v);
  if (!Number.isInteger(n)) return 'Whole numbers only.';
  if (n < min) return min === 0 ? 'Can’t be negative.' : `At least ${min}.`;
  if (n > 2000) return 'At most 2,000.';
  return null;
}

/** One editable request. Holds a local draft until saved; recovers from conflicts inline. */
function NeedEditor({ need, label }) {
  const { updateNeed, isPending, online } = useOps();
  const [draft, setDraft] = useState({ requested: String(need.requested), urgency: need.urgency });
  const [conflict, setConflict] = useState(null);
  const [touched, setTouched] = useState(false);

  // When the server value changes and the user hasn't edited, follow it.
  useEffect(() => {
    if (!touched) setDraft({ requested: String(need.requested), urgency: need.urgency });
  }, [need.requested, need.urgency, touched]);

  const error = validQty(draft.requested, 0);
  const dirty = Number(draft.requested) !== need.requested || draft.urgency !== need.urgency;
  const lowered = Number(draft.requested) < need.fulfilled + need.pledged;

  const save = async () => {
    if (error) return;
    const r = await updateNeed(need, draft);
    if (r?.ok) { setTouched(false); setConflict(null); }
    if (r?.conflict) setConflict(r.conflict);
  };

  return (
    <li className={`editor urgency-rail-${need.urgency}`}>
      <div className="editor-head">
        <div className="editor-id">
          <ItemTag type={need.itemType} label={label} />
          <UrgencyBadge urgency={need.urgency} />
        </div>
        <p className="editor-nums num">
          <span><b>{need.fulfilled}</b> delivered</span><span><b>{need.pledged}</b> en route</span><span><b>{need.open}</b> still needed</span>
        </p>
      </div>
      <CoverageBar requested={need.requested} fulfilled={need.fulfilled} pledged={need.pledged} />
      <div className="editor-form">
        <Field label="Total needed" error={touched ? error : null}>
          {(p) => <Stepper {...p} label="total needed" value={draft.requested} onChange={(v) => { setTouched(true); setDraft((d) => ({ ...d, requested: v })); }} />}
        </Field>
        <Field label="Urgency">
          {(p) => (
            <select {...p} className="input select" value={draft.urgency} onChange={(e) => { setTouched(true); setDraft((d) => ({ ...d, urgency: e.target.value })); }}>
              {Object.entries(URGENCY).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}
            </select>
          )}
        </Field>
        <div className="editor-actions">
          {dirty && <Button variant="ghost" size="md" icon={RotateCcw} onClick={() => { setTouched(false); setConflict(null); }} aria-label="Discard changes">Discard</Button>}
          <Button variant="primary" icon={Save} disabled={!dirty || !!error || !online} loading={isPending(`need:${need.id}`)} onClick={save}>Save</Button>
        </div>
      </div>
      {dirty && lowered && !error && (
        <p className="editor-hint"><Truck size={13} aria-hidden /> Volunteers already bringing more than this will be offered another shelter. Earlier claims keep priority.</p>
      )}
      {conflict && (
        <div className="callout callout-warning" role="alert">
          <AlertTriangle size={16} aria-hidden />
          <div>
            <p className="callout-title">Someone else saved this request first</p>
            <p>It now asks for <b className="num">{conflict.requested}</b> ({URGENCY[conflict.urgency]?.label.toLowerCase()} urgency). Your change of {draft.requested} wasn’t saved.</p>
            <div className="callout-actions">
              <Button size="sm" onClick={() => { setTouched(false); setConflict(null); }}>Use latest</Button>
              <Button size="sm" variant="ghost" onClick={() => setConflict(null)}>Keep my edit and save again</Button>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

function NewNeed({ shelterId, itemTypes }) {
  const { createNeed, isPending, online } = useOps();
  const [form, setForm] = useState({ itemType: 'blanket', requested: '20', urgency: 'high' });
  const [touched, setTouched] = useState(false);
  const error = validQty(form.requested, 1);
  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (error) return;
    const r = await createNeed({ shelterId, ...form, requested: Number(form.requested) });
    if (r?.ok) { setForm((f) => ({ ...f, requested: '20' })); setTouched(false); }
  };
  return (
    <form className="new-need" onSubmit={submit} noValidate>
      <Field label="Item">
        {(p) => <select {...p} className="input select" value={form.itemType} onChange={(e) => setForm({ ...form, itemType: e.target.value })}>{Object.entries(itemTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}
      </Field>
      <Field label="How many" error={touched ? error : null}>
        {(p) => <Stepper {...p} label="how many" min={1} value={form.requested} onChange={(v) => setForm({ ...form, requested: v })} />}
      </Field>
      <Field label="Urgency">
        {(p) => <select {...p} className="input select" value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })}>{Object.entries(URGENCY).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}</select>}
      </Field>
      <Button type="submit" variant="primary" icon={Plus} loading={isPending('need:new')} disabled={!online}>Post request</Button>
    </form>
  );
}

const DESCRIPTION = 'Post what your shelter needs tonight and adjust it as beds fill. Changes reach volunteers within seconds.';

export function ShelterDesk({ route }) {
  const { data } = useOps();
  return (
    <CoordinatorGate route={route} role="shelter" description={DESCRIPTION} options={data.shelters}>
      {(profile) => <ShelterDeskFor route={route} profile={profile} />}
    </CoordinatorGate>
  );
}

function ShelterDeskFor({ route, profile }) {
  const { data } = useOps();
  // Only the shelters this coordinator manages (all, for admins). The API enforces the same rule.
  const shelters = allowedFor(profile, 'shelter', data.shelters);
  const [picked, setShelterId] = useState(() => localStorage.getItem(SHELTER_KEY));
  const shelterId = shelters.some((s) => s.id === picked) ? picked : shelters[0]?.id;
  useEffect(() => { if (shelterId) localStorage.setItem(SHELTER_KEY, shelterId); }, [shelterId]);

  if (!shelterId) {
    return (
      <>
        <PageHeader route={route} description={DESCRIPTION} actions={<CoordinatorBadge profile={profile} />} />
        <EmptyState icon={Bed} title="No shelter on your account yet">Ask an admin to link your account to your shelter.</EmptyState>
      </>
    );
  }

  const shelter = data.shelters.find((s) => s.id === shelterId);
  const needs = data.needs.filter((n) => n.shelterId === shelterId);
  const incoming = data.bundles.filter((b) => b.shelterId === shelterId && (b.status === 'CLAIMED' || b.status === 'PICKED_UP'))
    .sort((a, b) => (a.status === 'PICKED_UP' ? -1 : 1) - (b.status === 'PICKED_UP' ? -1 : 1));
  const totals = needs.reduce((t, n) => ({ requested: t.requested + n.requested, fulfilled: t.fulfilled + n.fulfilled, pledged: t.pledged + n.pledged, open: t.open + n.open }), { requested: 0, fulfilled: 0, pledged: 0, open: 0 });

  return (
    <>
      <PageHeader
        route={route}
        description={DESCRIPTION}
        actions={(
          <>
            <CoordinatorBadge profile={profile} />
            <label className="select-wrap shelter-pick">
              <span className="sr-only">Shelter</span>
              <select className="input select" value={shelterId} onChange={(e) => setShelterId(e.target.value)}>
                {shelters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </>
        )}
      />

      <section className="kpis kpis-4" aria-label={`${shelter?.name} summary`}>
        <div className="kpi"><div className="kpi-head"><Bed size={15} aria-hidden /><span>Beds</span></div><p className="kpi-value num">{shelter?.capacity}</p><p className="kpi-sub">{shelter?.contact}</p></div>
        <div className="kpi"><div className="kpi-head"><Inbox size={15} aria-hidden /><span>Still needed</span></div><p className="kpi-value num">{totals.open}</p><p className="kpi-sub">of {totals.requested} requested</p></div>
        <div className="kpi kpi-warning"><div className="kpi-head"><Truck size={15} aria-hidden /><span>On the way</span></div><p className="kpi-value num">{totals.pledged}</p><p className="kpi-sub">{incoming.length} volunteer run{incoming.length === 1 ? '' : 's'}</p></div>
        <div className="kpi kpi-success"><div className="kpi-head"><Inbox size={15} aria-hidden /><span>Received</span></div><p className="kpi-value num">{totals.fulfilled}</p><p className="kpi-sub">delivered so far</p></div>
      </section>

      <div className="grid-2-1">
        <div className="stack-6">
          <Panel title="Current requests" description="Lower a number when you’re covered. Drivers already carrying more get pointed to another shelter." actions={<CoverageLegend />} flush>
            {needs.length === 0 ? <EmptyState icon={Inbox} title="No requests yet">Post your first request below.</EmptyState> : (
              <ul className="editors">{needs.map((n) => <NeedEditor key={n.id} need={n} label={data.itemTypes[n.itemType]} />)}</ul>
            )}
          </Panel>
          <Panel title="Ask for something new">
            <NewNeed shelterId={shelterId} itemTypes={data.itemTypes} />
          </Panel>
        </div>

        <Panel title="Coming to you" description="Volunteers with a claim for this shelter." flush>
          {incoming.length === 0 ? <EmptyState icon={Truck} title="Nobody is on the way yet" /> : (
            <ul className="rows">
              {incoming.map((b) => (
                <li key={b.id} className="row">
                  <div className="row-main">
                    <p className="row-title"><ItemTag type={b.itemType} qty={b.qty} label={data.itemTypes[b.itemType].toLowerCase()} /></p>
                    <p className="row-sub">with {b.claimedByName}{b.status === 'CLAIMED' && b.leaseUntil ? ` · collecting by ${clock(b.leaseUntil)}` : ''}</p>
                  </div>
                  <BundleStatus status={b.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
