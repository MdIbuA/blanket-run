import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, MapPin, PackageSearch, Search, X } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { PageHeader } from '../../shell/AppShell.jsx';
import { api } from '../../lib/api.js';
import { SORTS, selectNeeds } from '../../lib/domain.js';
import { Button, CoverageBar, CoverageLegend, EmptyState, ItemTag, Panel, Segmented, Skeleton, UrgencyBadge } from '../../ui/primitives.jsx';

const URGENCY_FILTER = [
  { value: 'all', label: 'All' },
  { value: 'critical', label: 'Critical' },
  { value: 'high', label: 'High' },
  { value: 'normal', label: 'Normal' },
];

/** Ranked bundles for one need. Refetched only when matching stock changes. */
function Matches({ need, shelterName }) {
  const { data, claim, isPending, online } = useOps();
  const [state, setState] = useState({ loading: true, matches: [], error: null });
  const stockKey = data.bundles.filter((b) => b.itemType === need.itemType && b.status === 'AVAILABLE').map((b) => b.id).join(',');

  useEffect(() => {
    const ctrl = new AbortController();
    setState((s) => ({ ...s, loading: s.matches.length === 0 }));
    api('GET', `/needs/${need.id}/matches`, null, { signal: ctrl.signal })
      .then((r) => setState({ loading: false, matches: r.matches, error: null }))
      .catch((e) => e.name !== 'AbortError' && setState((s) => ({ ...s, loading: false, error: e })));
    return () => ctrl.abort();
  }, [need.id, stockKey]);

  if (state.loading) {
    return <div className="matches" aria-busy="true">{[0, 1].map((i) => <div key={i} className="match"><Skeleton w="60%" h={14} /><Skeleton w={72} h={30} r={6} /></div>)}</div>;
  }
  if (state.error && !state.matches.length) return <p className="matches-msg">Couldn’t load bundles. {state.error.message}</p>;
  if (!state.matches.length) {
    return <p className="matches-msg">No {data.itemTypes[need.itemType].toLowerCase()} in stock right now. New donations show up here as soon as they’re logged.</p>;
  }
  return (
    <div className="matches">
      <p className="matches-head">Closest bundles for {shelterName}, best fit first</p>
      <ul>
        {state.matches.map((m, i) => (
          <li key={m.bundle.id} className="match">
            <div className="match-main">
              <ItemTag type={m.bundle.itemType} qty={m.bundle.qty} label={data.itemTypes[m.bundle.itemType].toLowerCase()} />
              <span className="match-where"><MapPin size={13} aria-hidden /> {m.point?.name}</span>
              <span className="match-meta num">{m.km} km to shelter{m.bundle.note ? ` · ${m.bundle.note}` : ''}</span>
            </div>
            <Button
              size="sm"
              variant={i === 0 ? 'primary' : 'secondary'}
              loading={isPending(`bundle:${m.bundle.id}`)}
              disabled={!online}
              onClick={() => claim(m.bundle, need.id)}
              aria-label={`Claim ${m.bundle.qty} ${data.itemTypes[m.bundle.itemType]} at ${m.point?.name} for ${shelterName}`}
            >
              Claim
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NeedsBoard({ route }) {
  const { data, navigate } = useOps();
  const [query, setQuery] = useState('');
  const [urgency, setUrgency] = useState('all');
  const [itemType, setItemType] = useState('all');
  const [sort, setSort] = useState('priority');
  const [hideCovered, setHideCovered] = useState(true);
  const [open, setOpen] = useState(route.params.focus || null);
  const focusRef = useRef(null);

  useEffect(() => {
    if (!route.params.focus) return;
    setOpen(route.params.focus);
    requestAnimationFrame(() => focusRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }, [route.params.focus]);

  const rows = useMemo(() => selectNeeds(data, { query, urgency, itemType, hideCovered, sort }), [data, query, urgency, itemType, hideCovered, sort]);
  const filtered = query || urgency !== 'all' || itemType !== 'all';
  const reset = () => { setQuery(''); setUrgency('all'); setItemType('all'); };

  const toggle = (id) => {
    setOpen((cur) => (cur === id ? null : id));
    if (route.params.focus) navigate('/needs');
  };

  return (
    <>
      <PageHeader route={route} description="Requests from night shelters. Find the closest stock and claim it. A claim holds the bundle for you for 90 minutes." />

      <div className="toolbar" role="search">
        <label className="search">
          <Search size={15} aria-hidden />
          <span className="sr-only">Search shelters or items</span>
          <input className="input" type="search" placeholder="Search shelters or items" value={query} onChange={(e) => setQuery(e.target.value)} />
          {query && <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setQuery('')}><X size={14} aria-hidden /></button>}
        </label>
        <Segmented label="Urgency" value={urgency} onChange={setUrgency} options={URGENCY_FILTER} size="sm" />
        <label className="select-wrap">
          <span className="sr-only">Item type</span>
          <select className="input select" value={itemType} onChange={(e) => setItemType(e.target.value)}>
            <option value="all">All items</option>
            {Object.entries(data.itemTypes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="select-wrap">
          <span className="sr-only">Sort by</span>
          <select className="input select" value={sort} onChange={(e) => setSort(e.target.value)}>
            {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>Sort: {v}</option>)}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={hideCovered} onChange={(e) => setHideCovered(e.target.checked)} />
          <span>Hide covered</span>
        </label>
      </div>

      <Panel flush title={`${rows.length} request${rows.length === 1 ? '' : 's'}`} actions={<CoverageLegend />}>
        {rows.length === 0 ? (
          <EmptyState
            icon={PackageSearch}
            title={filtered ? 'No requests match these filters' : 'Nothing is waiting for a volunteer'}
            action={filtered ? <Button size="sm" onClick={reset}>Clear filters</Button> : null}
          >
            {filtered ? 'Try a different search or urgency.' : 'Every request is delivered or on its way.'}
          </EmptyState>
        ) : (
          <ul className="need-list">
            {rows.map(({ need, shelter, stock }) => {
              const isOpen = open === need.id;
              const label = data.itemTypes[need.itemType];
              return (
                <li key={need.id} ref={need.id === route.params.focus ? focusRef : undefined} className={`need-item urgency-rail-${need.urgency}${isOpen ? ' is-open' : ''}`}>
                  <div className="need-row">
                    <div className="need-id">
                      <p className="need-shelter">{shelter?.name}</p>
                      <div className="need-tags"><ItemTag type={need.itemType} label={label} /><UrgencyBadge urgency={need.urgency} /></div>
                    </div>
                    <div className="need-progress">
                      <CoverageBar requested={need.requested} fulfilled={need.fulfilled} pledged={need.pledged} />
                      <p className="need-nums num">
                        <span><b>{need.fulfilled}</b> delivered</span>
                        <span><b>{need.pledged}</b> en route</span>
                        <span>of <b>{need.requested}</b></span>
                      </p>
                    </div>
                    <div className="need-open">
                      {need.open > 0 ? <><p className="num figure">{need.open}</p><p className="figure-label">still needed</p></> : <p className="covered-label">Covered</p>}
                    </div>
                    <div className="need-stock">
                      {stock.qty > 0 ? (
                        <>
                          <p className="num">{stock.qty} in stock</p>
                          <p className="muted text-xs">{stock.nearestKm != null ? `nearest ${stock.nearestKm} km` : ''}</p>
                        </>
                      ) : <p className="muted text-sm">No stock yet</p>}
                    </div>
                    <div className="need-action">
                      {need.open > 0 && (
                        <Button
                          size="sm"
                          variant={isOpen ? 'secondary' : stock.qty > 0 ? 'primary' : 'secondary'}
                          iconRight={ChevronRight}
                          className={isOpen ? 'chev-open' : ''}
                          aria-expanded={isOpen}
                          aria-controls={`m-${need.id}`}
                          onClick={() => toggle(need.id)}
                        >
                          {isOpen ? 'Hide' : 'Find stock'}
                        </Button>
                      )}
                    </div>
                  </div>
                  {isOpen && <div id={`m-${need.id}`}><Matches need={need} shelterName={shelter?.name} /></div>}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </>
  );
}
