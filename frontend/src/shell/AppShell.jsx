import { useEffect, useState } from 'react';
import {
  Activity, BedDouble, ClipboardList, FlaskConical, HandHeart, LayoutDashboard, LogOut, Monitor, Moon,
  MoreHorizontal, Package, PackagePlus, PanelLeftClose, PanelLeftOpen, PencilLine, RefreshCw, Route, Sun, WifiOff,
} from 'lucide-react';
import { Button, Dialog, Field, Logo, Segmented } from '../ui/primitives.jsx';
import { clock, timeAgo } from '../lib/format.js';
import { validateName } from '../lib/api.js';

export const NAV = [
  { group: 'Operate', items: [
    { path: '/', label: 'Overview', icon: LayoutDashboard, title: 'Tonight’s operations' },
    { path: '/needs', label: 'Needs', icon: ClipboardList, title: 'Needs board' },
    { path: '/stock', label: 'Stock', icon: Package, title: 'Stock at collection points' },
    { path: '/runs', label: 'My runs', icon: Route, title: 'My runs', badge: 'runs' },
  ] },
  { group: 'Coordinate', items: [
    { path: '/shelter', label: 'Shelter desk', icon: BedDouble, title: 'Shelter desk' },
    { path: '/donations', label: 'Donation desk', icon: PackagePlus, title: 'Donation desk' },
  ] },
  { group: 'Insights', items: [
    { path: '/impact', label: 'Impact', icon: HandHeart, title: 'Impact' },
    { path: '/activity', label: 'Activity', icon: Activity, title: 'Activity log' },
    { path: '/race', label: 'Race lab', icon: FlaskConical, title: 'Race lab' },
  ] },
];
export const ALL_ROUTES = NAV.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group })));
const MOBILE_PRIMARY = ['/', '/needs', '/runs'];

const SYNC = {
  live: { label: 'Live', tone: 'success' },
  stale: { label: 'Out of date', tone: 'warning' },
  connecting: { label: 'Connecting', tone: 'neutral' },
  unreachable: { label: 'Server unreachable', tone: 'critical' },
  offline: { label: 'Offline', tone: 'critical' },
};

export function SyncStatus({ conn, receivedAt, now, onRetry, compact }) {
  const s = SYNC[conn];
  const ago = receivedAt ? timeAgo(receivedAt, now) : '';
  return (
    <div className={`sync sync-${s.tone}${compact ? ' sync-compact' : ''}`}>
      <span className="sync-dot" aria-hidden />
      <span className="sync-text">
        <span className="sync-label">{s.label}</span>
        {!compact && receivedAt > 0 && <span className="sync-ago num"> · synced {ago}</span>}
        {compact && <span className="sr-only">{receivedAt ? `, synced ${ago}` : ''}</span>}
      </span>
      {!compact && conn !== 'live' && conn !== 'connecting' && (
        <button type="button" className="sync-retry" onClick={onRetry} aria-label="Retry sync now">
          <RefreshCw size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}

export function ConnectionBanner({ conn, receivedAt, now, onRetry }) {
  if (conn === 'live' || conn === 'connecting') return null;
  const when = receivedAt ? `${clock(receivedAt)} (${timeAgo(receivedAt, now)})` : 'no data yet';
  const msg = {
    offline: ['You’re offline.', `Showing the board as of ${when}. Claims and updates are paused until you reconnect.`],
    unreachable: ['Can’t reach the server.', `Showing the board as of ${when}. We’ll keep retrying every few seconds.`],
    stale: ['This board may be out of date.', `Last confirmed ${when}. Refreshing…`],
  }[conn];
  return (
    <div className={`conn-banner conn-${conn}`} role="status">
      <WifiOff size={16} aria-hidden />
      <p><strong>{msg[0]}</strong> {msg[1]}</p>
      {conn !== 'offline' && <Button size="sm" variant="ghost" icon={RefreshCw} onClick={onRetry}>Retry</Button>}
    </div>
  );
}

const THEME_OPTIONS = [
  { value: 'system', label: 'System', icon: Monitor, iconOnly: true },
  { value: 'light', label: 'Light', icon: Sun, iconOnly: true },
  { value: 'dark', label: 'Dark', icon: Moon, iconOnly: true },
];

export function ThemeSwitch({ theme, setTheme, size = 'sm' }) {
  return <Segmented label="Colour theme" value={theme} onChange={setTheme} options={THEME_OPTIONS} size={size} />;
}

function NavLinks({ path, counts, collapsed, onNavigate }) {
  return NAV.map((g) => (
    <div key={g.group} className="nav-group">
      <p className="nav-group-label" aria-hidden={collapsed || undefined}>{g.group}</p>
      <ul>
        {g.items.map((item) => {
          const active = path === item.path;
          const count = item.badge ? counts[item.badge] : 0;
          return (
            <li key={item.path}>
              <a
                href={`#${item.path}`}
                className={`nav-link${active ? ' active' : ''}`}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? item.label : undefined}
                onClick={onNavigate}
              >
                <item.icon size={17} aria-hidden />
                <span className="nav-label">{item.label}</span>
                {count > 0 && <span className="nav-count num">{count}<span className="sr-only"> active</span></span>}
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  ));
}

function IdentityButton({ volunteer, onOpen, collapsed }) {
  const initials = volunteer.name.split(/\s+/).map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return (
    <button type="button" className="identity" onClick={onOpen} aria-label={collapsed ? `${volunteer.name}, volunteer settings` : undefined} title={collapsed ? volunteer.name : undefined}>
      <span className="avatar" aria-hidden>{initials}</span>
      {!collapsed && (
        <span className="identity-text">
          <span className="identity-name">{volunteer.name}</span>
          <span className="identity-role">Volunteer on this device</span>
          <span className="sr-only">, volunteer settings</span>
        </span>
      )}
    </button>
  );
}

export function IdentityDialog({ open, onClose, volunteer, onRename, onSignOut, activeRuns }) {
  const [name, setName] = useState(volunteer.name);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (open) {
      setName(volunteer.name);
      setError(null);
    }
  }, [open, volunteer.name]);
  const submit = (e) => {
    e.preventDefault();
    const err = validateName(name);
    if (err) return setError(err);
    onRename(name);
    onClose();
  };
  return (
    <Dialog open={open} onClose={onClose} title="Volunteer on this device" description="Your name is shown to shelters and other volunteers on claims and deliveries." size="sm">
      <form onSubmit={submit} className="stack-4" noValidate>
        <Field label="Display name" error={error}>
          {(p) => <input {...p} className="input" value={name} maxLength={30} autoComplete="given-name" data-autofocus onChange={(e) => { setName(e.target.value); setError(null); }} />}
        </Field>
        <div className="row-end">
          <Button type="submit" variant="primary" icon={PencilLine}>Save name</Button>
        </div>
      </form>
      <hr className="divider" />
      <div className="stack-2">
        <p className="text-sm muted">
          {activeRuns > 0
            ? `You have ${activeRuns} active run${activeRuns > 1 ? 's' : ''}. Finish or release ${activeRuns > 1 ? 'them' : 'it'} before switching volunteer, or they will stay assigned to you.`
            : 'Switching lets someone else volunteer from this device. This is not a login: it only changes the name sent with claims.'}
        </p>
        <div>
          <Button variant="ghost" icon={LogOut} onClick={() => { onSignOut(); onClose(); }} disabled={activeRuns > 0}>Switch volunteer</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function AppShell({ route, counts, volunteer, theme, setTheme, conn, receivedAt, now, onRetry, onIdentity, children, isDesktop }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('blanketrun.nav') === 'collapsed');
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => localStorage.setItem('blanketrun.nav', collapsed ? 'collapsed' : 'open'), [collapsed]);
  useEffect(() => setMoreOpen(false), [route.path]);

  const current = ALL_ROUTES.find((r) => r.path === route.path) || ALL_ROUTES[0];
  const rail = !isDesktop || collapsed;

  return (
    <div className={`shell${collapsed ? ' is-collapsed' : ''}`}>
      <a href="#main" className="skip-link" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>

      <aside className="sidebar" aria-label="Primary">
        <div className="sidebar-top">
          <a href="#/" className="brand">
            <Logo size={28} />
            <span className="brand-text">
              <span className="brand-name">Blanket Run</span>
              <span className="brand-sub">Delhi · Winter operations</span>
            </span>
          </a>
        </div>
        <nav className="sidebar-nav" aria-label="Workspaces">
          <NavLinks path={route.path} counts={counts} collapsed={rail} />
        </nav>
        <div className="sidebar-foot">
          <SyncStatus conn={conn} receivedAt={receivedAt} now={now} onRetry={onRetry} compact={rail} />
          {!rail && <ThemeSwitch theme={theme} setTheme={setTheme} />}
          <IdentityButton volunteer={volunteer} onOpen={onIdentity} collapsed={rail} />
          {isDesktop && (
            <button type="button" className="collapse-btn" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}>
              {collapsed ? <PanelLeftOpen size={16} aria-hidden /> : <PanelLeftClose size={16} aria-hidden />}
              {!collapsed && <span>Collapse</span>}
            </button>
          )}
        </div>
      </aside>

      <header className="topbar">
        <a href="#/" className="brand" aria-label="Blanket Run overview"><Logo size={26} /></a>
        <p className="topbar-title">{current.label}</p>
        <SyncStatus conn={conn} receivedAt={receivedAt} now={now} onRetry={onRetry} compact />
        <IdentityButton volunteer={volunteer} onOpen={onIdentity} collapsed />
      </header>

      <main id="main" tabIndex={-1} className="main">
        {children}
      </main>

      <nav className="bottom-nav" aria-label="Workspaces">
        {ALL_ROUTES.filter((r) => MOBILE_PRIMARY.includes(r.path)).map((r) => (
          <a key={r.path} href={`#${r.path}`} className={`bn-link${route.path === r.path ? ' active' : ''}`} aria-current={route.path === r.path ? 'page' : undefined}>
            <span className="bn-icon">
              <r.icon size={20} aria-hidden />
              {r.badge && counts[r.badge] > 0 && <span className="bn-count num">{counts[r.badge]}</span>}
            </span>
            <span>{r.label}</span>
          </a>
        ))}
        <button type="button" className={`bn-link${!MOBILE_PRIMARY.includes(route.path) ? ' active' : ''}`} onClick={() => setMoreOpen(true)} aria-haspopup="dialog">
          <span className="bn-icon"><MoreHorizontal size={20} aria-hidden /></span>
          <span>More</span>
        </button>
      </nav>

      <Dialog open={moreOpen} onClose={() => setMoreOpen(false)} title="All workspaces" size="sm" variant="sheet">
        <nav aria-label="All workspaces" className="sheet-nav">
          <NavLinks path={route.path} counts={counts} onNavigate={() => setMoreOpen(false)} />
        </nav>
        <div className="sheet-foot">
          <span className="text-sm muted">Theme</span>
          <ThemeSwitch theme={theme} setTheme={setTheme} size="md" />
        </div>
      </Dialog>
    </div>
  );
}

export function PageHeader({ route, title, description, actions, meta }) {
  const r = ALL_ROUTES.find((x) => x.path === route.path);
  return (
    <header className="page-head">
      <div className="page-head-text">
        <nav aria-label="Breadcrumb" className="crumbs">
          <ol>
            <li>{r?.group || 'Operate'}</li>
            <li aria-current="page">{r?.label}</li>
          </ol>
        </nav>
        <h1 className="page-title">{title || r?.title}</h1>
        {description && <p className="page-desc">{description}</p>}
      </div>
      {(actions || meta) && <div className="page-head-actions">{meta}{actions}</div>}
    </header>
  );
}
