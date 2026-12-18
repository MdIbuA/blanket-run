import { ArrowRight, MapPin, Users } from 'lucide-react';
import { useOps } from '../ops.jsx';
import { Button, Dialog, ItemTag } from '../../ui/primitives.jsx';

/**
 * Shown when a claim loses the race. Framed as a normal operational event:
 * explain, name who has it, and offer the next best bundles with one tap.
 */
export function ConflictDialog() {
  const { conflict, clearConflict, data, claim, isPending, navigate, online, volunteer } = useOps();
  const open = Boolean(conflict);
  const b = conflict?.bundle;
  const delivered = conflict?.code === 'ALREADY_DELIVERED' || b?.status === 'DELIVERED';
  const mine = b?.claimedBy === volunteer?.id;
  const who = mine ? 'You (on another device)' : b?.claimedByName;
  const alts = conflict?.alternatives || [];
  const label = b ? data?.itemTypes[b.itemType]?.toLowerCase() : '';

  return (
    <Dialog
      open={open}
      onClose={clearConflict}
      title={delivered ? 'Already delivered' : 'Someone claimed this first'}
      description={delivered
        ? 'This bundle reached a shelter before your claim arrived.'
        : `${who || 'Another volunteer'} claimed these ${b?.qty ?? ''} ${label} a moment before you. The server accepts exactly one claim per bundle, so nobody makes a wasted trip.`}
      size="md"
    >
      {b && !delivered && (
        <div className="conflict-who">
          <Users size={16} aria-hidden />
          <p><strong>{who}</strong> has it{b.leaseUntil ? ` until ${new Date(b.leaseUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : ''}. If they don’t collect it by then, it comes back to the pool.</p>
        </div>
      )}
      <h3 className="dialog-section">{alts.length ? 'Next best bundles' : 'No alternatives in stock'}</h3>
      {alts.length ? (
        <ul className="alt-list">
          {alts.map((a, i) => (
            <li key={a.bundle.id} className="alt">
              <div className="alt-main">
                <ItemTag type={a.bundle.itemType} qty={a.bundle.qty} label={data?.itemTypes[a.bundle.itemType]?.toLowerCase()} />
                <p className="alt-where"><MapPin size={13} aria-hidden /> {a.point?.name}{a.km != null && <span className="num muted"> · {a.km} km</span>}</p>
              </div>
              <Button
                size="sm"
                variant={i === 0 ? 'primary' : 'secondary'}
                data-autofocus={i === 0 ? true : undefined}
                loading={isPending(`bundle:${a.bundle.id}`)}
                disabled={!online}
                onClick={() => claim(a.bundle, conflict.needId)}
              >
                Claim this
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted text-sm">There’s no other {label} in stock right now. Try another request on the needs board.</p>
      )}
      <div className="row-end mt-4">
        <Button variant="ghost" iconRight={ArrowRight} onClick={() => { clearConflict(); navigate('/needs'); }}>Browse all needs</Button>
      </div>
    </Dialog>
  );
}
