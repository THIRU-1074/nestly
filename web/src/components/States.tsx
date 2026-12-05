// Loading, error and empty states. Every list in the app uses these three.
import type { ReactNode } from 'react';
import { ApiError } from '../api/client';
import { IconAlert, IconLeaf, IconRefresh } from './Icons';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <span className="spinner" role="status">
      <span className="visually-hidden">{label}</span>
    </span>
  );
}

/** Grey placeholder rows while data loads. */
export function Loading({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" className="stack">
      <span className="visually-hidden">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton" aria-hidden="true" />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry, title }: { error: unknown; onRetry?: () => void; title?: string }) {
  const missing = error instanceof ApiError && error.isMissingRoute;
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  const ref = error instanceof ApiError ? error.requestId : undefined;
  return (
    <div className={`state ${missing ? 'state--soon' : 'state--error'}`} role={missing ? undefined : 'alert'}>
      <span className="state__icon" aria-hidden="true">
        {missing ? <IconLeaf size={28} /> : <IconAlert size={28} />}
      </span>
      <h2 className="state__title">{title ?? (missing ? 'Coming soon' : 'That did not load')}</h2>
      <p className="state__text">{message}</p>
      {ref && !missing && <p className="state__ref">Reference {ref}</p>}
      {onRetry && (
        <button type="button" className="btn btn--ghost" onClick={onRetry}>
          <IconRefresh size={16} /> Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="state">
      {icon && (
        <span className="state__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <h2 className="state__title">{title}</h2>
      {children && <div className="state__text">{children}</div>}
    </div>
  );
}

/**
 * Renders loading / error / empty / content for one async value, so pages cannot forget a state.
 */
export function AsyncView<T>({
  state,
  empty,
  isEmpty,
  rows,
  children,
}: {
  state: { data: T | undefined; error: Error | undefined; loading: boolean; reload: () => void };
  empty?: ReactNode;
  isEmpty?: (data: T) => boolean;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  if (state.data === undefined) return <Loading rows={rows} />;
  const blank = isEmpty ? isEmpty(state.data) : Array.isArray(state.data) && state.data.length === 0;
  if (blank && empty) return <>{empty}</>;
  return <>{children(state.data)}</>;
}
