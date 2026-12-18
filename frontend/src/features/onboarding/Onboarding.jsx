import { useEffect, useState } from 'react';
import { ArrowRight, Info } from 'lucide-react';
import { api, validateName } from '../../lib/api.js';
import { nf } from '../../lib/format.js';
import { Button, Field, Logo, Skeleton } from '../../ui/primitives.jsx';

const STEPS = [
  ['Pick a need', 'Shelters post what they’re short of tonight. The most urgent are at the top.'],
  ['Claim a bundle', 'It’s held for you alone for 90 minutes, so no one else drives to the same bag.'],
  ['Pick up and deliver', 'If plans change at the shelter, you’ll be pointed to one that still needs it.'],
];

export function Onboarding({ onSave }) {
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [touched, setTouched] = useState(false);
  const [live, setLive] = useState(null);

  // Real numbers for tonight, so the first screen tells the truth about the need.
  useEffect(() => {
    const ctrl = new AbortController();
    api('GET', '/state', null, { retries: 1, signal: ctrl.signal, as: null })
      .then((s) => setLive({
        needed: s.stats.itemsStillNeeded,
        shelters: new Set(s.needs.filter((n) => n.open > 0).map((n) => n.shelterId)).size,
        stock: s.stats.itemsInStock,
      }))
      .catch(() => setLive(false));
    return () => ctrl.abort();
  }, []);

  const submit = (e) => {
    e.preventDefault();
    setTouched(true);
    const err = validateName(name);
    setError(err);
    if (!err) onSave(name);
  };

  return (
    <div className="onboard">
      <section className="onboard-intro" aria-labelledby="ob-title">
        <div className="onboard-brand"><Logo size={32} /><span>Blanket Run</span></div>
        <h1 id="ob-title" className="onboard-title">Get donated winter wear to the shelters that asked for it, tonight.</h1>

        <dl className="onboard-live" aria-live="polite">
          {live === null ? (
            [0, 1, 2].map((i) => <div key={i}><dt><Skeleton w={90} h={12} /></dt><dd><Skeleton w={56} h={26} /></dd></div>)
          ) : live === false ? (
            <p className="text-sm muted">Live figures are unavailable right now. You can still sign in.</p>
          ) : (
            <>
              <div><dt>Items still needed</dt><dd className="num">{nf.format(live.needed)}</dd></div>
              <div><dt>Shelters waiting</dt><dd className="num">{live.shelters}</dd></div>
              <div><dt>Ready at drop-off points</dt><dd className="num">{nf.format(live.stock)}</dd></div>
            </>
          )}
        </dl>

        <ol className="onboard-steps">
          {STEPS.map(([t, d], i) => (
            <li key={t}>
              <span className="step-num num" aria-hidden>{i + 1}</span>
              <div><p className="step-title">{t}</p><p className="step-desc">{d}</p></div>
            </li>
          ))}
        </ol>
      </section>

      <section className="onboard-form-wrap" aria-labelledby="ob-form-title">
        <form className="onboard-form" onSubmit={submit} noValidate>
          <h2 id="ob-form-title" className="onboard-form-title">Start volunteering</h2>
          <p className="muted text-sm">Takes ten seconds. No account or password.</p>
          <Field label="Your first name" error={touched ? error : null} hint="Shown to shelters and other volunteers on your claims.">
            {(p) => (
              <input
                {...p}
                className="input input-lg"
                value={name}
                autoFocus
                autoComplete="given-name"
                maxLength={30}
                placeholder="e.g. Priya"
                onChange={(e) => { setName(e.target.value); if (touched) setError(validateName(e.target.value)); }}
              />
            )}
          </Field>
          <Button type="submit" variant="primary" size="lg" block iconRight={ArrowRight}>Continue</Button>
          <p className="onboard-note">
            <Info size={14} aria-hidden />
            <span>This is not a secure sign-in. Your name and a random ID are stored only on this device, and anyone using it can act under this name.</span>
          </p>
        </form>
      </section>
    </div>
  );
}
