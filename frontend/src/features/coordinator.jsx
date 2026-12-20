import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { KeyRound, LogIn, LogOut, ShieldCheck } from 'lucide-react';
import { COGNITO, devSignIn, profileFrom, signIn, signOut, subscribe } from '../lib/auth.js';
import { PageHeader } from '../shell/AppShell.jsx';
import { Button, Field, Panel } from '../ui/primitives.jsx';

const KEY = 'blanketrun.coordinator';
const snapshot = () => sessionStorage.getItem(KEY);

/** The signed-in coordinator (for display and filtering only; the API enforces access). */
export function useCoordinator() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => {
    try { return profileFrom(JSON.parse(raw)?.claims); } catch { return null; }
  }, [raw]);
}

const ROLE = {
  shelter: { group: 'shelter-coordinators', label: 'shelter coordinator', ids: 'shelterIds' },
  donation: { group: 'donation-coordinators', label: 'donation coordinator', ids: 'pointIds' },
};

export const canAct = (profile, role) => Boolean(profile && (profile.isAdmin || profile.groups.includes(ROLE[role].group)));

/** Which of `items` (shelters or points) this coordinator may manage. */
export function allowedFor(profile, role, items) {
  if (!profile) return [];
  if (profile.isAdmin) return items;
  const ids = new Set(profile[ROLE[role].ids]);
  return items.filter((x) => ids.has(x.id));
}

export function CoordinatorBadge({ profile }) {
  return (
    <span className="coord-badge">
      <ShieldCheck size={14} aria-hidden />
      <span>{profile.name}{profile.isAdmin ? ' · admin' : ''}</span>
      <Button size="sm" variant="ghost" icon={LogOut} onClick={signOut}>Sign out</Button>
    </span>
  );
}

function DevSignIn({ role, options }) {
  const [name, setName] = useState('');
  const [asAdmin, setAsAdmin] = useState(false);
  const [id, setId] = useState(options[0]?.id || '');
  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    devSignIn({ name: name.trim(), role: asAdmin ? 'admin' : role, ids: [id] });
  };
  return (
    <form className="stack-4" onSubmit={submit} noValidate>
      <p className="callout callout-warning"><KeyRound size={16} aria-hidden /><span>Local development sign-in. Deployed builds use Amazon Cognito instead, and the live API rejects these tokens.</span></p>
      <Field label="Your name">{(p) => <input {...p} className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />}</Field>
      <Field label={role === 'shelter' ? 'Your shelter' : 'Your collection point'}>
        {(p) => (
          <select {...p} className="input select" value={id} onChange={(e) => setId(e.target.value)} disabled={asAdmin}>
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </Field>
      <label className="check"><input type="checkbox" checked={asAdmin} onChange={(e) => setAsAdmin(e.target.checked)} /> <span>Sign in as admin (all shelters and points)</span></label>
      <Button type="submit" variant="primary" icon={LogIn} disabled={!name.trim()}>Sign in</Button>
    </form>
  );
}

/**
 * Coordinator screens render their content only for a coordinator with the
 * right role; everyone else sees why, and how to sign in. Volunteers are never
 * asked to sign in anywhere else.
 */
export function CoordinatorGate({ route, role, description, options, children }) {
  const profile = useCoordinator();
  const [error] = useState(() => sessionStorage.getItem('blanketrun.signinError'));
  useEffect(() => { sessionStorage.removeItem('blanketrun.signinError'); }, []);
  if (canAct(profile, role)) return children(profile);
  const signedInWrongRole = Boolean(profile);
  return (
    <>
      <PageHeader route={route} description={description} actions={profile ? <CoordinatorBadge profile={profile} /> : null} />
      <div className="grid-1-1">
        <Panel title={signedInWrongRole ? `This desk is for ${ROLE[role].label}s` : 'Coordinator sign-in'}
          description={signedInWrongRole
            ? `You’re signed in as ${profile.name}, which doesn’t include this role. Ask an admin to add it.`
            : `Only a ${ROLE[role].label} can make changes here. Volunteers don’t need an account: claim and deliver from Needs and My runs.`}>
          {error && <p className="field-error" role="alert">{error}</p>}
          {signedInWrongRole ? <Button icon={LogOut} onClick={signOut}>Sign out</Button>
            : COGNITO ? <Button variant="primary" icon={LogIn} onClick={signIn}>Sign in</Button>
              : <DevSignIn role={role} options={options} />}
        </Panel>
      </div>
    </>
  );
}
