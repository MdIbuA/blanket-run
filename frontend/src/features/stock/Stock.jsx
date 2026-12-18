import { useMemo, useState } from 'react';
import { Clock, MapPin, Navigation, PackageOpen } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { BundleStatus, Button, EmptyState, ItemTag, Panel } from '../../ui/primitives.jsx';
import { bestNeedFor, byId, mapsUrl } from '../../lib/domain.js';
import { clock } from '../../lib/format.js';

export function Stock({ route }) {
  const { data, claim, isPending, online, volunteer } = useOps();
  const [itemType, setItemType] = useState('all');
  const shelters = byId(data.shelters);

  const groups = useMemo(() => data.points.map((p) => {
    const bundles = data.bundles
      .filter((b) => b.pointId === p.id && b.status !== 'PICKED_UP' && (itemType === 'all' || b.itemType === itemType))
      .sort((a, b) => (a.status === 'AVAILABLE' ? -1 : 1) - (b.status === 'AVAILABLE' ? -1 : 1) || b.qty - a.qty);
    const available = bundles.filter((b) => b.status === 'AVAILABLE').reduce((t, b) => t + b.qty, 0);
    return { point: p, bundles, available };
  }), [data, itemType]);

  const total = groups.reduce((t, g) => t + g.available, 0);

  return (
    <>
      <PageHeader
        route={route}
        description="Everything waiting at drop-off points. Claiming here sends the bundle to the most urgent shelter that needs it."
        meta={<p className="head-meta"><span className="num">{total}</span> items ready to collect</p>}
      />
      <div className="toolbar">
        <label className="select-wrap">
          <span className="sr-only">Item type</span>
          <select className="input select" value={itemType} onChange={(e) => setItemType(e.target.value)}>
            <option value="all">All items</option>
            {Object.entries(data.itemTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>
      <div className="stock-grid">
        {groups.map(({ point, bundles, available }) => (
          <Panel
            key={point.id}
            flush
            title={point.name}
            description={<><MapPin size={12} aria-hidden /> {point.area} · open {point.hours}</>}
            actions={<a className="link-sm" href={mapsUrl(point)} target="_blank" rel="noreferrer"><Navigation size={13} aria-hidden /> Map<span className="sr-only"> for {point.name} (opens maps)</span></a>}
          >
            {bundles.length === 0 ? (
              <EmptyState icon={PackageOpen} title="Nothing here right now" />
            ) : (
              <ul className="rows">
                {bundles.map((b) => {
                  const label = data.itemTypes[b.itemType].toLowerCase();
                  const target = b.status === 'AVAILABLE' ? bestNeedFor(b, data) : null;
                  const mine = b.claimedBy === volunteer.id;
                  return (
                    <li key={b.id} className="row">
                      <div className="row-main">
                        <p className="row-title"><ItemTag type={b.itemType} qty={b.qty} label={label} /></p>
                        <p className="row-sub">
                          {b.status === 'AVAILABLE'
                            ? (target ? <>Would go to <strong>{shelters[target.shelterId]?.name}</strong></> : 'No shelter has asked for this yet')
                            : <><Clock size={12} aria-hidden /> {mine ? 'Yours' : b.claimedByName} until {clock(b.leaseUntil)}</>}
                          {b.note && <span className="muted"> · {b.note}</span>}
                        </p>
                      </div>
                      <div className="row-action">
                        {b.status === 'AVAILABLE' ? (
                          <Button
                            size="sm"
                            loading={isPending(`bundle:${b.id}`)}
                            disabled={!online}
                            onClick={() => claim(b)}
                            aria-label={`Claim ${b.qty} ${label} at ${point.name}`}
                          >
                            Claim
                          </Button>
                        ) : <BundleStatus status={b.status}>{mine ? 'Yours' : 'Claimed'}</BundleStatus>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="panel-foot num">{available} available</p>
          </Panel>
        ))}
      </div>
    </>
  );
}
