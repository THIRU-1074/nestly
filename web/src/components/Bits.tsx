// Small presentational pieces shared by many pages.
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { MemberPublic } from '../api/types';
import { copyText } from '../lib/clipboard';
import { enumLabel, initials } from '../lib/format';
import { IconCheck, IconChevronLeft, IconCopy } from './Icons';
import { useToast } from './Toasts';

export type Tone = 'neutral' | 'accent' | 'good' | 'warn' | 'bad' | 'info';

export function Chip({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`chip chip--${tone}`}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  // rent
  DUE: 'warn',
  PARTIAL: 'info',
  PAID: 'good',
  PENDING: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
  // complaints
  OPEN: 'warn',
  IN_PROGRESS: 'info',
  RESOLVED: 'good',
  CLOSED: 'neutral',
  // members / pgs
  ACTIVE: 'good',
  INVITED: 'info',
  INACTIVE: 'neutral',
  SUSPENDED: 'bad',
  // tournaments
  REGISTRATION: 'accent',
  COMPLETED: 'good',
  CANCELLED: 'neutral',
  // priority
  LOW: 'neutral',
  MEDIUM: 'info',
  HIGH: 'bad',
};

/** A chip coloured by a well-known status value. */
export function StatusChip({ status }: { status: string }) {
  return <Chip tone={STATUS_TONE[status] ?? 'neutral'}>{enumLabel(status)}</Chip>;
}

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

/** "Priya · A-101", the only member identity residents see of each other. */
export function MemberName({ member, showRoom = true }: { member: MemberPublic | null; showRoom?: boolean }) {
  if (!member) return <span className="muted">Unassigned</span>;
  return (
    <span className="member-name">
      {member.displayName}
      {showRoom && member.room && <span className="muted"> · {member.room}</span>}
    </span>
  );
}

export function CopyButton({ text, label = 'Copy', className }: { text: string; label?: string; className?: string }) {
  const toast = useToast();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`btn btn--ghost btn--sm ${className ?? ''}`}
      onClick={async () => {
        const ok = await copyText(text);
        if (ok) {
          setDone(true);
          window.setTimeout(() => setDone(false), 1500);
        } else {
          toast.show('Copy failed. Long-press to copy instead.', 'error');
        }
      }}
      aria-label={`${label}: ${text}`}
    >
      {done ? <IconCheck size={16} /> : <IconCopy size={16} />}
      {done ? 'Copied' : label}
    </button>
  );
}

export function PageHeader({
  title,
  subtitle,
  back,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  back?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head__main">
        {back && (
          <Link to={back} className="icon-btn page-head__back" aria-label="Back">
            <IconChevronLeft />
          </Link>
        )}
        <div>
          <h1 className="page-head__title">{title}</h1>
          {subtitle && <p className="page-head__sub">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="page-head__actions">{actions}</div>}
    </header>
  );
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className ?? ''}`}>
      {(title || actions) && (
        <header className="card__head">
          {title && <h2 className="card__title">{title}</h2>}
          {actions && <div className="card__actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** A big-number tile for dashboards. */
export function StatTile({ label, value, hint, tone, to }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; to?: string }) {
  const body = (
    <>
      <span className="tile__label">{label}</span>
      <span className="tile__value">{value}</span>
      {hint && <span className="tile__hint">{hint}</span>}
    </>
  );
  const cls = `tile ${tone ? `tile--${tone}` : ''}`;
  return to ? (
    <Link to={to} className={`${cls} tile--link`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Accessible segmented tabs (role=tablist). */
export function Tabs<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; badge?: number }[];
  label: string;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          className={`tabs__tab ${value === o.value ? 'is-active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.badge ? <span className="badge">{o.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Badge({ count, label }: { count: number; label?: string }) {
  if (!count) return null;
  return (
    <span className="badge" aria-label={label ?? `${count} new`}>
      {count > 99 ? '99+' : count}
    </span>
  );
}
