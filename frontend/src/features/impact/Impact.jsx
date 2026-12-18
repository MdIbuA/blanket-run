import { HandHeart, MapPin, Package, Users } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { Button, CoverageBar, EmptyState, Panel, TableScroll } from '../../ui/primitives.jsx';
import { byId } from '../../lib/domain.js';
import { nf, plural, timeAgo } from '../../lib/format.js';

export function Impact({ route }) {
  const { data, volunteer, serverNow, navigate } = useOps();
  const people = data.contributors || [];
  const me = people.find((c) => c.id === volunteer.id);
  const team = people.reduce((t, c) => ({ deliveries: t.deliveries + c.deliveries, items: t.items + c.items }), { deliveries: 0, items: 0 });
  const shelters = byId(data.shelters);
  const byShelter = Object.values(data.needs.reduce((acc, n) => {
    const s = (acc[n.shelterId] ||= { shelter: shelters[n.shelterId], requested: 0, fulfilled: 0, pledged: 0 });
    s.requested += n.requested;
    s.fulfilled += Math.min(n.fulfilled, n.requested);
    s.pledged += Math.min(n.pledged, Math.max(0, n.requested - n.fulfilled));
    return acc;
  }, {})).sort((a, b) => b.fulfilled / (b.requested || 1) - a.fulfilled / (a.requested || 1));

  return (
    <>
      <PageHeader route={route} description="What volunteers have delivered so far, and how close each shelter is to being covered." />

      <section className="impact-hero" aria-label="Your contribution">
        {me ? (
          <>
            <p className="eyebrow">Your contribution</p>
            <p className="impact-line">
              You’ve delivered <b className="num">{nf.format(me.items)}</b> items in <b className="num">{plural(me.deliveries, 'run')}</b> to <b className="num">{plural(me.shelters, 'shelter')}</b>.
            </p>
          </>
        ) : (
          <>
            <p className="eyebrow">Your contribution</p>
            <p className="impact-line">Your deliveries will show up here.</p>
            <Button variant="primary" size="sm" onClick={() => navigate('/needs')}>Find a need</Button>
          </>
        )}
        <dl className="impact-team">
          <div><dt><Users size={14} aria-hidden /> Volunteers who delivered</dt><dd className="num">{people.length}</dd></div>
          <div><dt><Package size={14} aria-hidden /> Items delivered</dt><dd className="num">{nf.format(team.items)}</dd></div>
          <div><dt><HandHeart size={14} aria-hidden /> Deliveries</dt><dd className="num">{team.deliveries}</dd></div>
        </dl>
      </section>

      <div className="grid-1-1">
        <Panel title="Volunteers" description="Everyone who has completed a delivery, by items delivered." flush>
          {people.length === 0 ? <EmptyState icon={Users} title="No deliveries yet" /> : (
            <TableScroll label="Volunteers by items delivered"><table className="table">
              <thead><tr><th scope="col">Volunteer</th><th scope="col" className="ta-r">Runs</th><th scope="col" className="ta-r">Items</th><th scope="col" className="ta-r hide-sm">Shelters</th><th scope="col" className="ta-r hide-sm">Last</th></tr></thead>
              <tbody>
                {people.map((c) => (
                  <tr key={c.id} className={c.id === volunteer.id ? 'is-me' : ''}>
                    <th scope="row">{c.name}{c.id === volunteer.id && <span className="you-tag">You</span>}</th>
                    <td className="ta-r num">{c.deliveries}</td>
                    <td className="ta-r num">{c.items}</td>
                    <td className="ta-r num hide-sm">{c.shelters}</td>
                    <td className="ta-r muted hide-sm">{timeAgo(c.lastAt, serverNow())}</td>
                  </tr>
                ))}
              </tbody>
            </table></TableScroll>
          )}
        </Panel>

        <Panel title="Shelters" description="Share of everything each shelter has asked for that has arrived." flush>
          <ul className="rows">
            {byShelter.map((s) => {
              const pct = Math.round((s.fulfilled / (s.requested || 1)) * 100);
              return (
                <li key={s.shelter?.id} className="row row-stack">
                  <div className="row-split">
                    <p className="row-title"><MapPin size={13} aria-hidden /> {s.shelter?.name}</p>
                    <p className="num text-sm"><b>{pct}%</b> <span className="muted">· {s.fulfilled} of {s.requested}</span></p>
                  </div>
                  <CoverageBar requested={s.requested} fulfilled={s.fulfilled} pledged={s.pledged} size="sm" />
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>
    </>
  );
}
