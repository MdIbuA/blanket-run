import { forwardRef, useEffect, useId, useRef } from 'react';
import {
  AlertOctagon, AlertTriangle, CheckCircle2, CircleDashed, Clock, Loader2, Minus, Plus, Truck, X, CircleDot,
} from 'lucide-react';
import { URGENCY } from '../lib/domain.js';

export const Spinner = ({ size = 14, label }) => (
  <Loader2 size={size} className="spin" aria-hidden={label ? undefined : true} aria-label={label} />
);

/**
 * Buttons. `loading` keeps the label width (no layout shift), disables the
 * button and announces busy state.
 */
export const Button = forwardRef(function Button(
  { variant = 'secondary', size = 'md', loading = false, icon: Icon, iconRight: IconRight, children, className = '', disabled, block, onClick, ...rest },
  ref,
) {
  // While loading the button stays focusable (aria-disabled, not disabled), so a
  // keyboard user's focus is not dropped to <body> mid-request.
  return (
    <button
      ref={ref}
      type="button"
      className={`btn btn-${variant} btn-${size}${block ? ' btn-block' : ''}${loading ? ' is-loading' : ''} ${className}`}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      {...rest}
    >
      {loading ? <Spinner size={size === 'lg' ? 18 : 15} /> : Icon && <Icon size={size === 'lg' ? 18 : 15} aria-hidden />}
      {children && <span className="btn-label">{children}</span>}
      {IconRight && !loading && <IconRight size={15} aria-hidden />}
    </button>
  );
});

export function IconButton({ icon: Icon, label, size = 'md', className = '', ...rest }) {
  return (
    <button type="button" className={`icon-btn icon-btn-${size} ${className}`} aria-label={label} title={label} {...rest}>
      <Icon size={size === 'sm' ? 15 : 18} aria-hidden />
    </button>
  );
}

const URGENCY_ICON = { critical: AlertOctagon, high: AlertTriangle, normal: CircleDashed };
export function UrgencyBadge({ urgency, compact }) {
  const Icon = URGENCY_ICON[urgency] || CircleDashed;
  return (
    <span className={`badge urgency-${urgency}`}>
      <Icon size={13} aria-hidden />
      {compact ? <span className="sr-only">{URGENCY[urgency]?.label} priority</span> : <span>{URGENCY[urgency]?.label}</span>}
    </span>
  );
}

const BUNDLE_STATUS = {
  AVAILABLE: { label: 'Available', icon: CircleDot, tone: 'info' },
  CLAIMED: { label: 'Claimed', icon: Clock, tone: 'warning' },
  PICKED_UP: { label: 'In transit', icon: Truck, tone: 'warning' },
  DELIVERED: { label: 'Delivered', icon: CheckCircle2, tone: 'success' },
};
export function BundleStatus({ status, children }) {
  const s = BUNDLE_STATUS[status] || BUNDLE_STATUS.AVAILABLE;
  const Icon = s.icon;
  return (
    <span className={`badge tone-${s.tone}`}>
      <Icon size={13} aria-hidden />
      <span>{children || s.label}</span>
    </span>
  );
}

export function Badge({ tone = 'neutral', icon: Icon, children, className = '' }) {
  return (
    <span className={`badge tone-${tone} ${className}`}>
      {Icon && <Icon size={13} aria-hidden />}
      {children}
    </span>
  );
}

export function ItemTag({ type, label, qty }) {
  return (
    <span className={`item-tag it-${type}`}>
      <span className="item-dot" aria-hidden />
      {qty != null && <span className="num item-qty">{qty}</span>}
      <span>{label}</span>
    </span>
  );
}

/**
 * Delivered / en route / open, as one bar plus text. The text carries the
 * meaning; the bar is a visual summary (aria-hidden).
 */
export function CoverageBar({ requested, fulfilled, pledged, size = 'md' }) {
  const total = Math.max(requested, fulfilled + pledged, 1);
  const pct = (v) => `${Math.min(100, (v / total) * 100)}%`;
  return (
    <div className={`coverage coverage-${size}`} aria-hidden>
      <span className="seg seg-done" style={{ width: pct(fulfilled) }} />
      <span className="seg seg-road" style={{ width: pct(pledged) }} />
    </div>
  );
}

export function CoverageLegend() {
  return (
    <div className="legend" aria-hidden>
      <span><i className="sw sw-done" />Delivered</span>
      <span><i className="sw sw-road" />En route</span>
      <span><i className="sw sw-open" />Still needed</span>
    </div>
  );
}

export function Panel({ title, description, actions, children, className = '', flush, as: Tag = 'section', id }) {
  const hid = useId();
  return (
    <Tag className={`panel ${flush ? 'panel-flush' : ''} ${className}`} aria-labelledby={title ? hid : undefined} id={id}>
      {(title || actions) && (
        <header className="panel-head">
          <div className="panel-titles">
            {title && <h2 id={hid} className="panel-title">{title}</h2>}
            {description && <p className="panel-desc">{description}</p>}
          </div>
          {actions && <div className="panel-actions">{actions}</div>}
        </header>
      )}
      {children}
    </Tag>
  );
}

/** Horizontal scroll container for wide tables; focusable so keyboard users can scroll it. */
export const TableScroll = ({ label, children }) => (
  <div className="table-scroll" role="region" aria-label={label} tabIndex={0}>{children}</div>
);

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="empty">
      {Icon && <span className="empty-icon"><Icon size={20} aria-hidden /></span>}
      <p className="empty-title">{title}</p>
      {children && <p className="empty-body">{children}</p>}
      {action}
    </div>
  );
}

export const Skeleton = ({ w = '100%', h = 14, r, className = '' }) => (
  <span className={`skeleton ${className}`} style={{ width: w, height: h, borderRadius: r }} aria-hidden />
);

export function Field({ label, hint, error, children, id: givenId, className = '' }) {
  const auto = useId();
  const id = givenId || auto;
  const describedBy = [hint && `${id}-hint`, error && `${id}-err`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field ${error ? 'has-error' : ''} ${className}`}>
      <label htmlFor={id} className="field-label">{label}</label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint && !error && <p id={`${id}-hint`} className="field-hint">{hint}</p>}
      {error && <p id={`${id}-err`} className="field-error" role="alert"><AlertTriangle size={13} aria-hidden />{error}</p>}
    </div>
  );
}

/** Integer input with − / + steppers (large targets for gloved hands). */
export function Stepper({ value, onChange, min = 0, max = 2000, step = 1, label, ...inputProps }) {
  const n = Number(value);
  const set = (v) => onChange(String(Math.min(max, Math.max(min, v))));
  return (
    <div className="stepper">
      <button type="button" className="stepper-btn" aria-label={`Decrease ${label}`} onClick={() => set((Number.isFinite(n) ? n : min) - step)} disabled={Number.isFinite(n) && n <= min}>
        <Minus size={15} aria-hidden />
      </button>
      <input
        className="input stepper-input num"
        inputMode="numeric"
        pattern="[0-9]*"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ''))}
        {...inputProps}
      />
      <button type="button" className="stepper-btn" aria-label={`Increase ${label}`} onClick={() => set((Number.isFinite(n) ? n : min) + step)} disabled={Number.isFinite(n) && n >= max}>
        <Plus size={15} aria-hidden />
      </button>
    </div>
  );
}

export function Segmented({ label, value, onChange, options, size = 'md' }) {
  return (
    <div className={`segmented segmented-${size}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'on' : ''}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const i = options.findIndex((x) => x.value === value);
            const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
            if (!d) return;
            e.preventDefault();
            const next = options[(i + d + options.length) % options.length];
            onChange(next.value);
            e.currentTarget.parentElement.querySelectorAll('button')[options.indexOf(next)]?.focus();
          }}
          tabIndex={value === o.value ? 0 : -1}
        >
          {o.icon && <o.icon size={14} aria-hidden />}
          <span className={o.iconOnly ? 'sr-only' : ''}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Modal dialog on the native <dialog>: real focus containment, Esc to close,
 * inert background, top-layer stacking. Focus returns to the opener.
 */
export function Dialog({ open, onClose, title, description, children, footer, size = 'md', initialFocus, tone, variant = 'center' }) {
  const ref = useRef(null);
  const opener = useRef(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
      requestAnimationFrame(() => {
        const target = initialFocus?.current || d.querySelector('[data-autofocus]') || d.querySelector('button, [href], input, select');
        target?.focus();
      });
    } else if (!open && d.open) {
      d.close();
    }
  }, [open, initialFocus]);

  useEffect(() => {
    const d = ref.current;
    const onCloseEvt = () => {
      onClose?.();
      // Return focus to whatever opened the dialog. If live data removed it in
      // the meantime (e.g. the bundle someone else claimed), land on the main
      // region rather than letting focus fall to <body>.
      const back = opener.current?.isConnected && !opener.current.disabled ? opener.current : document.getElementById('main');
      back?.focus({ preventScroll: !opener.current?.isConnected });
    };
    d?.addEventListener('close', onCloseEvt);
    return () => d?.removeEventListener('close', onCloseEvt);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      className={`dialog dialog-${size} dialog-${variant} ${tone ? `dialog-${tone}` : ''}`}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      {open && (
        <div className="dialog-inner">
          <header className="dialog-head">
            <div>
              <h2 id={titleId} className="dialog-title">{title}</h2>
              {description && <p id={descId} className="dialog-desc">{description}</p>}
            </div>
            <IconButton icon={X} label="Close" size="sm" onClick={() => ref.current.close()} />
          </header>
          <div className="dialog-body">{children}</div>
          {footer && <footer className="dialog-foot">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

export function Logo({ size = 28 }) {
  // A folded blanket over a route line: the product in one mark.
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="logo-mark">
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M8 11.5h16v3.2H8z" fill="#fff" opacity=".95" />
      <path d="M8 16.3h16v3.2H8z" fill="#fff" opacity=".7" />
      <path d="M8 21.1h10" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="2.2 3" opacity=".9" />
      <circle cx="22.6" cy="21.1" r="1.9" fill="#fff" />
    </svg>
  );
}
