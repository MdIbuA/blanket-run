import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { clearVolunteer, getVolunteer, saveVolunteer } from './lib/api.js';
import { connectionState, useBoard } from './hooks/useBoard.js';
import { useHashRoute, useMediaQuery, useNow, useOnline, useTheme } from './hooks/misc.js';
import { ToastProvider, useToast } from './ui/toasts.jsx';
import { Button, EmptyState, Skeleton } from './ui/primitives.jsx';
import { ALL_ROUTES, AppShell, ConnectionBanner, IdentityDialog } from './shell/AppShell.jsx';
import { OpsProvider } from './features/ops.jsx';
import { Onboarding } from './features/onboarding/Onboarding.jsx';
import { Overview } from './features/overview/Overview.jsx';
import { NeedsBoard } from './features/needs/NeedsBoard.jsx';
import { MyRuns } from './features/runs/MyRuns.jsx';
import { ConflictDialog } from './features/runs/ConflictDialog.jsx';
import { Stock } from './features/stock/Stock.jsx';
import { ActivityPage } from './features/activity/Activity.jsx';
import { CloudOff } from 'lucide-react';

// Coordinator and insight screens are not on a volunteer's critical path:
// split them out so the first load stays small on a phone.
const ShelterDesk = lazy(() => import('./features/shelter/ShelterDesk.jsx').then((m) => ({ default: m.ShelterDesk })));
const DonationDesk = lazy(() => import('./features/donations/DonationDesk.jsx').then((m) => ({ default: m.DonationDesk })));
const Impact = lazy(() => import('./features/impact/Impact.jsx').then((m) => ({ default: m.Impact })));
const RaceLab = lazy(() => import('./features/race/RaceLab.jsx').then((m) => ({ default: m.RaceLab })));

const SCREENS = {
  '/': Overview,
  '/needs': NeedsBoard,
  '/stock': Stock,
  '/runs': MyRuns,
  '/shelter': ShelterDesk,
  '/donations': DonationDesk,
  '/impact': Impact,
  '/activity': ActivityPage,
  '/race': RaceLab,
};

export default function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}

function Root() {
  const [volunteer, setVolunteer] = useState(getVolunteer);
  const [theme, setTheme] = useTheme();

  if (!volunteer) {
    return <Onboarding onSave={(name) => setVolunteer(saveVolunteer(name))} />;
  }
  return <Workspace volunteer={volunteer} setVolunteer={setVolunteer} theme={theme} setTheme={setTheme} />;
}

function Workspace({ volunteer, setVolunteer, theme, setTheme }) {
  const [route, navigate] = useHashRoute();
  const board = useBoard({ identityKey: volunteer.id });
  const online = useOnline();
  const now = useNow(1000);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [identityOpen, setIdentityOpen] = useState(false);
  const { toast } = useToast();
  const conn = connectionState(board, now, online);

  const known = ALL_ROUTES.some((r) => r.path === route.path);
  const Screen = SCREENS[route.path];
  const current = ALL_ROUTES.find((r) => r.path === route.path);

  // Title and focus follow the route, so screen readers hear the page change.
  const first = useRef(true);
  useEffect(() => {
    document.title = `${current?.label || 'Not found'} · Blanket Run`;
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [route.path, current?.label]);

  const retry = useCallback(() => board.refresh({ force: true }), [board]);
  const counts = { runs: board.data?.myRuns.length || 0 };

  return (
    <OpsProvider board={board} online={online} volunteer={volunteer} navigate={navigate}>
      <AppShell
        route={route}
        counts={counts}
        volunteer={volunteer}
        theme={theme}
        setTheme={setTheme}
        conn={conn}
        receivedAt={board.receivedAt}
        now={now}
        onRetry={retry}
        onIdentity={() => setIdentityOpen(true)}
        isDesktop={isDesktop}
      >
        <ConnectionBanner conn={conn} receivedAt={board.receivedAt} now={now} onRetry={retry} />
        {!board.data ? (
          conn === 'unreachable' || conn === 'offline' ? (
            <div className="page-pad">
              <EmptyState icon={CloudOff} title="Can’t load the board" action={<Button onClick={retry}>Try again</Button>}>
                {conn === 'offline' ? 'You’re offline. The board loads as soon as you reconnect.' : 'The server isn’t responding. We’ll keep trying every few seconds.'}
              </EmptyState>
            </div>
          ) : (
            <LoadingScreen />
          )
        ) : !known ? (
          <div className="page-pad">
            <EmptyState title="Page not found" action={<Button onClick={() => navigate('/')}>Go to overview</Button>}>
              There’s nothing at this address.
            </EmptyState>
          </div>
        ) : (
          <Suspense fallback={<LoadingScreen />}>
            <div className="page" key={route.path}>
              <Screen route={route} />
            </div>
          </Suspense>
        )}
      </AppShell>
      {board.data && <ConflictDialog />}
      <IdentityDialog
        open={identityOpen}
        onClose={() => setIdentityOpen(false)}
        volunteer={volunteer}
        activeRuns={counts.runs}
        onRename={(name) => {
          setVolunteer(saveVolunteer(name));
          toast('success', 'Name updated', 'New claims and deliveries use this name.');
        }}
        onSignOut={() => {
          clearVolunteer();
          setVolunteer(null);
          navigate('/');
        }}
      />
    </OpsProvider>
  );
}

function LoadingScreen() {
  return (
    <div className="page" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading the board…</span>
      <Skeleton w="40%" h={30} r={6} />
      <div className="kpis">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={92} r={10} />)}</div>
      <Skeleton h={320} r={10} />
    </div>
  );
}
