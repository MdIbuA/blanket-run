import { useMemo, useState } from 'react';
import { CheckCircle2, PackageOpen, PackagePlus } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { BundleStatus, Button, EmptyState, Field, ItemTag, Panel, Stepper, TableScroll } from '../../ui/primitives.jsx';
import { byId } from '../../lib/domain.js';
import { clock } from '../../lib/format.js';
import { CoordinatorBadge, CoordinatorGate, allowedFor } from '../coordinator.jsx';

function validate(form) {
  const e = {};
  const n = Number(form.qty);
  if (form.qty === '' || !Number.isInteger(n)) e.qty = 'Enter a whole number.';
  else if (n < 1) e.qty = 'At least 1.';
  else if (n > 500) e.qty = 'At most 500 per bundle. Split larger donations into several bundles.';
  if (form.note.length > 120) e.note = 'Keep notes under 120 characters.';
  return e;
}

const DESCRIPTION = 'Log donations as they arrive. One item type per bundle, so a volunteer can grab it and go.';

export function DonationDesk({ route }) {
  const { data } = useOps();
  return (
    <CoordinatorGate route={route} role="donation" description={DESCRIPTION} options={data.points}>
      {(profile) => <DonationDeskFor route={route} profile={profile} />}
    </CoordinatorGate>
  );
}

function DonationDeskFor({ route, profile }) {
  const { data, createBundle, isPending, online } = useOps();
  // Only the points this coordinator runs (all, for admins). The API enforces the same rule.
  const myPoints = allowedFor(profile, 'donation', data.points);
  const [form, setForm] = useState(() => ({ pointId: localStorage.getItem('blanketrun.point') || myPoints[0]?.id, itemType: 'blanket', qty: '10', note: '' }));
  const [touched, setTouched] = useState(false);
  const [last, setLast] = useState(null);
  const errors = validate(form);
  const points = byId(data.points);
  const pointId = myPoints.some((p) => p.id === form.pointId) ? form.pointId : myPoints[0]?.id;


  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    const r = await createBundle({ pointId, itemType: form.itemType, qty: Number(form.qty), note: form.note.trim() || undefined });
    if (r?.ok) {
      setLast(r.bundle);
      setForm((f) => ({ ...f, note: '' }));
      setTouched(false);
    }
  };

  const summary = useMemo(() => Object.entries(data.itemTypes).map(([type, label]) => {
    const row = { type, label, available: 0, claimed: 0, transit: 0 };
    for (const b of data.bundles) {
      if (b.itemType !== type) continue;
      if (b.status === 'AVAILABLE') row.available += b.qty;
      else if (b.status === 'CLAIMED') row.claimed += b.qty;
      else if (b.status === 'PICKED_UP') row.transit += b.qty;
    }
    return row;
  }).filter((r) => r.available + r.claimed + r.transit > 0), [data]);

  if (!pointId) {
    return (
      <>
        <PageHeader route={route} description={DESCRIPTION} actions={<CoordinatorBadge profile={profile} />} />
        <EmptyState icon={PackageOpen} title="No collection point on your account yet">Ask an admin to link your account to your collection point.</EmptyState>
      </>
    );
  }

  const here = data.bundles.filter((b) => b.pointId === pointId && b.status !== 'PICKED_UP').sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

  return (
    <>
      <PageHeader route={route} description={DESCRIPTION} actions={<CoordinatorBadge profile={profile} />} />
      <div className="grid-1-1">
        <Panel title="Log a donation">
          <form className="stack-4" onSubmit={submit} noValidate>
            <Field label="Collection point">
              {(p) => (
                <select {...p} className="input select" value={pointId} onChange={(e) => { localStorage.setItem('blanketrun.point', e.target.value); setForm({ ...form, pointId: e.target.value }); }}>
                  {myPoints.map((pt) => <option key={pt.id} value={pt.id}>{pt.name}</option>)}
                </select>
              )}
            </Field>
            <fieldset className="field">
              <legend className="field-label">Item</legend>
              <div className="choice-grid">
                {Object.entries(data.itemTypes).map(([k, v]) => (
                  <label key={k} className={`choice${form.itemType === k ? ' on' : ''}`}>
                    <input type="radio" name="itemType" value={k} checked={form.itemType === k} onChange={() => setForm({ ...form, itemType: k })} />
                    <span className={`item-dot it-${k}`} aria-hidden />
                    <span>{v}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label="Quantity" error={touched ? errors.qty : null} hint="Up to 500 per bundle.">
              {(p) => <Stepper {...p} label="quantity" min={1} max={500} value={form.qty} onChange={(v) => setForm({ ...form, qty: v })} />}
            </Field>
            <Field label="Note for volunteers (optional)" error={errors.note} hint={`${form.note.length}/120 · e.g. sizes M–XL, washed`}>
              {(p) => <input {...p} className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}
            </Field>
            <Button type="submit" variant="primary" size="lg" icon={PackagePlus} loading={isPending('bundle:new')} disabled={!online} block>Log bundle</Button>
            {last && (
              <p className="confirm" role="status">
                <CheckCircle2 size={15} aria-hidden />
                <span>Logged <b className="num">{last.qty}</b> {data.itemTypes[last.itemType].toLowerCase()} at {points[last.pointId]?.name}. Reference <code>{last.id}</code>.</span>
              </p>
            )}
          </form>
        </Panel>

        <div className="stack-6">
          <Panel title="Stock across all points" flush>
            <TableScroll label="Stock by item"><table className="table">
              <thead><tr><th scope="col">Item</th><th scope="col" className="ta-r">Available</th><th scope="col" className="ta-r">Claimed</th><th scope="col" className="ta-r">In transit</th></tr></thead>
              <tbody>
                {summary.map((r) => (
                  <tr key={r.type}>
                    <th scope="row"><ItemTag type={r.type} label={r.label} /></th>
                    <td className="ta-r num">{r.available}</td>
                    <td className="ta-r num">{r.claimed}</td>
                    <td className="ta-r num">{r.transit}</td>
                  </tr>
                ))}
              </tbody>
            </table></TableScroll>
          </Panel>

          <Panel title={`At ${points[pointId]?.name}`} description={points[pointId] && `Open ${points[pointId].hours}`} flush>
            {here.length === 0 ? <EmptyState icon={PackageOpen} title="Nothing waiting here" /> : (
              <ul className="rows">
                {here.map((b) => (
                  <li key={b.id} className="row">
                    <div className="row-main">
                      <p className="row-title"><ItemTag type={b.itemType} qty={b.qty} label={data.itemTypes[b.itemType].toLowerCase()} /></p>
                      <p className="row-sub">{b.status === 'AVAILABLE' ? (b.note || 'Ready to collect') : `${b.claimedByName} collecting by ${clock(b.leaseUntil)}`}</p>
                    </div>
                    <BundleStatus status={b.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
