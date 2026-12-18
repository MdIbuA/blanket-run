import { useMemo } from 'react';
import { AlertOctagon, ArrowRight, CheckCircle2, ClipboardList, Package, Route, Truck } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { Badge, Button, CoverageBar, CoverageLegend, EmptyState, ItemTag, Panel, UrgencyBadge, TableScroll } from '../../ui/primitives.jsx';
import { ActivityList } from '../activity/Activity.jsx';
import { byId, coverageByType, selectNeeds } from '../../lib/domain.js';
import { countdown, nf, plural } from '../../lib/format.js';
import { useNow } from '../../hooks/misc.js';

function Kpi({ label, value, sub, tone, icon: Icon }) {
  return (
    <div className={`kpi${tone ? ` kpi-${tone}` : ''}`}>
      <div className="kpi-head"><Icon size={15} aria-hidden /><span>{label}</span></div>
      <p className="kpi-value num">{value}</p>
      <p className="kpi-sub">{sub}</p>
    </div>
  );
}

function NextAction({ data, now, navigate }) {
  const points = byId(data.points);
  const shelters = byId(data.shelters);
  const run = data.myRuns[0];
  if (run) {
    const picked = run.status === 'PICKED_UP';
    const place = picked ? shelters[run.shelterId] : points[run.pointId];
    return (
      <div className="next">
        <p className="eyebrow">Your next step</p>
        <p className="next-title">{picked ? 'Deliver' : 'Pick up'} {run.qty} {data.itemTypes[run.itemType].toLowerCase()}</p>
        <p className="next-desc">
          {picked ? 'Drop off at ' : 'Collect from '}<strong>{place?.name}</strong>
          {!picked && run.leaseUntil && <> · held for you for <span className="num">{countdown(run.leaseUntil, now)}</span></>}
        </p>
        <Button variant="primary" iconRight={ArrowRight} onClick={() => navigate('/runs')}>Open my runs</Button>
      </div>
    );
  }
  const top = selectNeeds(data, { sort: 'priority' }).find((r) => r.stock.qty > 0);
  if (!top) {
    return (
      <div className="next">
        <p className="eyebrow">Your next step</p>
        <p className="next-title">Every request with stock is covered</p>
        <p className="next-desc">Check back soon, or log new donations at the donation desk.</p>
        <Button iconRight={ArrowRight} onClick={() => navigate('/donations')}>Donation desk</Button>
      </div>
    );
  }
  return (
    <div className="next">
      <p className="eyebrow">Most useful run right now</p>
      <p className="next-title">{top.shelter?.name} needs {top.need.open} {data.itemTypes[top.need.itemType].toLowerCase()}</p>
      <p className="next-desc">
        <UrgencyBadge urgency={top.need.urgency} /> Stock available {top.stock.nearestKm != null && <>· nearest <span className="num">{top.stock.nearestKm} km</span> away</>}
      </p>
      <Button variant="primary" iconRight={ArrowRight} onClick={() => navigate(`/needs?focus=${top.need.id}`)}>Find a bundle</Button>
    </div>
  );
}

export function Overview({ route }) {
  const { data, serverNow, navigate } = useOps();
  const now = useNow(1000, data.myRuns.length > 0) && serverNow();
  const s = data.stats;
  const coverage = useMemo(() => coverageByType(data), [data]);
  const priority = useMemo(() => selectNeeds(data, { sort: 'priority' }).slice(0, 6), [data]);
  const critical = data.needs.filter((n) => n.urgency === 'critical' && n.open > 0);
  const criticalItems = critical.reduce((t, n) => t + n.open, 0);
  const onRoad = data.bundles.filter((b) => b.status === 'CLAIMED' || b.status === 'PICKED_UP').length;
  const stockBundles = data.bundles.filter((b) => b.status === 'AVAILABLE');
  const stockPoints = new Set(stockBundles.map((b) => b.pointId)).size;
  const deliveries = (data.contributors || []).reduce((t, c) => t + c.deliveries, 0);

  return (
    <>
      <PageHeader route={route} description="What shelters still need, what’s on the road, and where to help next." />

      <section className="kpis" aria-label="Key figures">
        <Kpi icon={ClipboardList} label="Still needed" value={nf.format(s.itemsStillNeeded)} sub={`across ${plural(s.openNeeds, 'open request')}`} />
        <Kpi icon={AlertOctagon} label="Critical shortages" value={critical.length} sub={critical.length ? `${nf.format(criticalItems)} items at critical shelters` : 'None right now'} tone={critical.length ? 'critical' : undefined} />
        <Kpi icon={Truck} label="On the road" value={nf.format(s.itemsEnRoute)} sub={`${plural(onRoad, 'bundle')} claimed or in transit`} tone="warning" />
        <Kpi icon={CheckCircle2} label="Delivered" value={nf.format(s.itemsDelivered)} sub={`in ${plural(deliveries, 'delivery', 'deliveries')}`} tone="success" />
        <Kpi icon={Package} label="Ready to collect" value={nf.format(s.itemsInStock)} sub={`${plural(stockBundles.length, 'bundle')} at ${plural(stockPoints, 'point')}`} />
      </section>

      <div className="grid-overview">
        <Panel className="area-next" flush>
          <NextAction data={data} now={now} navigate={navigate} />
        </Panel>

        <Panel
          className="area-priority"
          title="Priority requests"
          description="Ordered by urgency, then by how much is still needed."
          actions={<Button size="sm" variant="ghost" iconRight={ArrowRight} onClick={() => navigate('/needs')}>All needs</Button>}
          flush
        >
          {priority.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="All requests are covered">Delivered or on the way. Nothing is waiting for a volunteer.</EmptyState>
          ) : (
            <ul className="rows">
              {priority.map(({ need, shelter, stock }) => (
                <li key={need.id}>
                  <a className={`row row-link urgency-rail-${need.urgency}`} href={`#/needs?focus=${need.id}`}>
                    <div className="row-main">
                      <p className="row-title">{shelter?.name}</p>
                      <p className="row-sub"><ItemTag type={need.itemType} label={data.itemTypes[need.itemType]} /> <UrgencyBadge urgency={need.urgency} /></p>
                    </div>
                    <div className="row-figure">
                      <p className="num figure">{need.open}</p>
                      <p className="figure-label">{stock.qty === 0 ? 'no stock' : 'needed'}</p>
                    </div>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="area-coverage" title="Coverage by item" description="Requested items, split into delivered, en route and still needed, against stock waiting at drop-off points." actions={<CoverageLegend />}>
          <TableScroll label="Coverage by item"><table className="table coverage-table">
            <thead>
              <tr><th scope="col">Item</th><th scope="col" className="w-bar">Progress</th><th scope="col" className="ta-r">Needed</th><th scope="col" className="ta-r">In stock</th><th scope="col" className="ta-r">Gap</th></tr>
            </thead>
            <tbody>
              {coverage.map((r) => (
                <tr key={r.type}>
                  <th scope="row"><ItemTag type={r.type} label={r.label} /></th>
                  <td className="w-bar">
                    <CoverageBar requested={r.requested} fulfilled={r.fulfilled} pledged={r.pledged} size="sm" />
                    <span className="sr-only">{r.fulfilled} delivered, {r.pledged} en route, {r.open} still needed, of {r.requested} requested</span>
                  </td>
                  <td className="ta-r num">{r.open}<span className="muted"> / {r.requested}</span></td>
                  <td className="ta-r num">{r.stock}</td>
                  <td className="ta-r">
                    {r.open === 0 ? <Badge tone="success" icon={CheckCircle2}>Covered</Badge>
                      : r.shortfall > 0 ? <Badge tone="critical" icon={AlertOctagon}>Short {r.shortfall}</Badge>
                        : <Badge tone="neutral">Stock covers it</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></TableScroll>
        </Panel>

        <Panel
          className="area-activity"
          title="Latest activity"
          actions={<Button size="sm" variant="ghost" iconRight={ArrowRight} onClick={() => navigate('/activity')}>Full log</Button>}
        >
          <ActivityList events={data.events} now={serverNow()} limit={7} />
        </Panel>
      </div>
      <p className="footnote">
        <Route size={13} aria-hidden /> Figures come straight from the server and refresh every 4 seconds. Urgency is set by each shelter.
      </p>
    </>
  );
}
