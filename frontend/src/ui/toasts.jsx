import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

const ToastCtx = createContext(null);
const ICON = { success: CheckCircle2, error: AlertTriangle, info: Info, warning: AlertTriangle };

/**
 * Toasts plus a screen-reader announcer. Errors go to an assertive live
 * region; everything else is polite. Toasts pause while hovered or focused.
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [announcement, setAnnouncement] = useState('');
  const timers = useRef(new Map());

  const dismiss = useCallback((id) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const schedule = useCallback((id, ms) => {
    clearTimeout(timers.current.get(id));
    timers.current.set(id, setTimeout(() => dismiss(id), ms));
  }, [dismiss]);

  const toast = useCallback((kind, title, description) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t.slice(-3), { id, kind, title, description }]);
    schedule(id, kind === 'error' ? 8000 : 5000);
    return id;
  }, [schedule]);

  const announce = useCallback((text) => {
    setAnnouncement('');
    requestAnimationFrame(() => setAnnouncement(text));
  }, []);

  const value = useMemo(() => ({ toast, announce }), [toast, announce]);
  const polite = toasts.filter((t) => t.kind !== 'error');
  const urgent = toasts.filter((t) => t.kind === 'error');

  const render = (t) => {
    const Icon = ICON[t.kind] || Info;
    return (
      <div
        key={t.id}
        className={`toast toast-${t.kind}`}
        onMouseEnter={() => clearTimeout(timers.current.get(t.id))}
        onMouseLeave={() => schedule(t.id, 3000)}
        onFocus={() => clearTimeout(timers.current.get(t.id))}
      >
        <Icon size={16} className="toast-icon" aria-hidden />
        <div className="toast-text">
          <p className="toast-title">{t.title}</p>
          {t.description && <p className="toast-desc">{t.description}</p>}
        </div>
        <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>
          <X size={14} aria-hidden />
        </button>
      </div>
    );
  };

  return (
    <ToastCtx.Provider value={value}>
      {children}
      <div className="toast-stack">
        <div role="status" aria-live="polite" className="toast-region">{polite.map(render)}</div>
        <div role="alert" aria-live="assertive" className="toast-region">{urgent.map(render)}</div>
      </div>
      <div className="sr-only" aria-live="polite" aria-atomic="true">{announcement}</div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);
