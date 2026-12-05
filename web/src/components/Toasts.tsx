// Toasts: at most three at a time, newest at the bottom. Each slides in, shows a thin bar for
// the time it has left (paused while hovered or focused), and fades out before it is removed;
// the others glide into place (FLIP on transform). The bar's own CSS animation is the timer,
// so pausing it pauses the dismissal too.
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api/client';
import { animate, DUR, EASE_OUT, prefersReducedMotion } from '../lib/motion';
import { IconAlert, IconCheck, IconClose, IconInfo } from './Icons';

export type ToastKind = 'info' | 'success' | 'error';

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  ms: number;
  leaving: boolean;
}

interface ToastApi {
  show: (message: string, kind?: ToastKind) => void;
  error: (e: unknown) => void;
}

const MAX_TOASTS = 3;

const ToastContext = createContext<ToastApi>({ show: () => {}, error: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  const stack = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<number, HTMLElement>());
  const lastTops = useRef(new Map<number, number>());

  const remove = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  /** Starts the exit animation; `remove` runs when it ends (at once under reduced motion). */
  const dismiss = useCallback(
    (id: number) => {
      if (prefersReducedMotion()) remove(id);
      else setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    },
    [remove],
  );

  const show = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = ++seq.current;
    const toast: Toast = { id, kind, message, ms: kind === 'error' ? 7000 : 4000, leaving: false };
    setToasts((t) => {
      const live = t.filter((x) => !x.leaving);
      const oldest = live.length >= MAX_TOASTS ? live[0]?.id : undefined;
      const kept = prefersReducedMotion() ? t.filter((x) => x.id !== oldest) : t.map((x) => (x.id === oldest ? { ...x, leaving: true } : x));
      return [...kept, toast];
    });
  }, []);

  const error = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError) show(e.message, 'error');
      else show(e instanceof Error ? e.message : 'Something went wrong.', 'error');
    },
    [show],
  );

  // FLIP: when toasts are added or removed, slide the others from where they were.
  useLayoutEffect(() => {
    const base = stack.current?.getBoundingClientRect().top ?? 0;
    const tops = new Map<number, number>();
    nodes.current.forEach((el, id) => {
      const top = base + el.offsetTop;
      tops.set(id, top);
      const before = lastTops.current.get(id);
      if (before !== undefined && Math.abs(before - top) > 0.5) {
        animate(el, [{ transform: `translateY(${before - top}px)` }, { transform: 'translateY(0)' }], { duration: DUR.base, easing: EASE_OUT });
      }
    });
    lastTops.current = tops;
  }, [toasts]);

  const value = useMemo(() => ({ show, error }), [show, error]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite" ref={stack}>
        {toasts.map((t) => (
          <div
            key={t.id}
            ref={(el) => {
              if (el) nodes.current.set(t.id, el);
              else nodes.current.delete(t.id);
            }}
            className={`toast toast--${t.kind} ${t.leaving ? 'is-leaving' : ''}`}
            onAnimationEnd={(e) => {
              if (e.animationName === 'toast-out') remove(t.id);
              else if (e.animationName === 'toast-timer' && !t.leaving) dismiss(t.id);
            }}
          >
            <span className="toast__icon" aria-hidden="true">
              {t.kind === 'error' ? <IconAlert /> : t.kind === 'success' ? <IconCheck /> : <IconInfo />}
            </span>
            <p className="toast__msg">{t.message}</p>
            <button type="button" className="icon-btn icon-btn--sm" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <IconClose />
            </button>
            <span className="toast__timer" style={{ animationDuration: `${t.ms}ms` }} aria-hidden="true" />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
