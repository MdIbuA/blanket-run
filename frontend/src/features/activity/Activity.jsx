import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardList, Clock, History, PackagePlus, PencilLine, Truck, Undo2 } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { EmptyState, Panel, Segmented } from '../../ui/primitives.jsx';
import { clock, timeAgo } from '../../lib/format.js';
import { useNow } from '../../hooks/misc.js';

export const EVENT_META = {
  DONATION: { label: 'Donation', icon: PackagePlus, tone: 'neutral' },
  NEED: { label: 'New request', icon: ClipboardList, tone: 'info' },
  NEED_CHANGED: { label: 'Request changed', icon: PencilLine, tone: 'warning' },
  CLAIM: { label: 'Claimed', icon: Clock, tone: 'info' },
  CONFLICT: { label: 'Conflict resolved', icon: AlertTriangle, tone: 'critical' },
  RELEASE: { label: 'Released', icon: Undo2, tone: 'neutral' },
  PICKUP: { label: 'Picked up', icon: Truck, tone: 'warning' },
  DELIVERED: { label: 'Delivered', icon: CheckCircle2, tone: 'success' },
};

export function ActivityList({ events, now, limit }) {
  const list = limit ? events.slice(0, limit) : events;
  if (!list.length) return <EmptyState icon={History} title="No activity yet">Claims, pickups and deliveries will appear here as they happen.</EmptyState>;
  return (
    <ol className="timeline">
      {list.map((e) => {
        const m = EVENT_META[e.type] || EVENT_META.DONATION;
        return (
          <li key={e.sk || `${e.at}-${e.message}`} className={`tl-item tone-${m.tone}`}>
            <span className="tl-icon" aria-hidden><m.icon size={14} /></span>
            <div className="tl-body">
              <p className="tl-msg">{e.message}</p>
              <p className="tl-meta">
                <span className="tl-type">{m.label}</span>
                <span aria-hidden> · </span>
                <time dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>{clock(e.at)} · {timeAgo(e.at, now)}</time>
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'movement', label: 'Movement' },
  { value: 'requests', label: 'Requests' },
  { value: 'conflicts', label: 'Conflicts' },
];
const GROUPS = {
  movement: ['CLAIM', 'PICKUP', 'DELIVERED', 'RELEASE', 'DONATION'],
  requests: ['NEED', 'NEED_CHANGED'],
  conflicts: ['CONFLICT'],
};

export function ActivityPage({ route }) {
  const { data, serverNow } = useOps();
  const now = useNow(15000) && serverNow();
  const [filter, setFilter] = useState('all');
  const events = useMemo(() => data.events.filter((e) => filter === 'all' || GROUPS[filter].includes(e.type)), [data.events, filter]);
  return (
    <>
      <PageHeader route={route} description="Every claim, pickup, delivery and request change from the last 24 hours, newest first." />
      <Panel
        title={`${events.length} event${events.length === 1 ? '' : 's'}`}
        description="Shows the 40 most recent. Older events expire automatically after 24 hours."
        actions={<Segmented label="Filter events" value={filter} onChange={setFilter} options={FILTERS} size="sm" />}
      >
        <ActivityList events={events} now={now} />
      </Panel>
    </>
  );
}
