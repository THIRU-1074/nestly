// Showing decrypted PII, or why it cannot be shown, without ever printing a crypto exception.
import type { ReactNode } from 'react';
import type { MemberPii } from '../../../api/types';
import { IconLock } from '../../../components/Icons';
import { LockBadge } from '../../../components/Lock';
import type { PiiView } from '../../../crypto/hooks';

/** One PII field for a table cell. */
export function PiiCell({ view, field }: { view: PiiView | undefined; field: keyof MemberPii }) {
  if (!view || view.state === 'loading') return <span className="muted">…</span>;
  if (view.state === 'none') return <span className="muted">—</span>;
  if (view.state === 'locked') {
    return (
      <span className="pii-locked" title={view.message}>
        <IconLock size={14} /> Encrypted
      </span>
    );
  }
  const value = view.pii[field];
  return value ? (
    <span className="nowrap">
      {value}
      <LockBadge />
    </span>
  ) : (
    <span className="muted">—</span>
  );
}

/** The whole "Private details" list for the member detail modal. */
export function PiiDetails({ view }: { view: PiiView }) {
  if (view.state === 'loading') return <p className="muted small">Decrypting…</p>;
  if (view.state === 'locked') {
    return (
      <p className="pii-locked">
        <IconLock size={16} /> {view.message}
      </p>
    );
  }
  const pii = view.state === 'ok' ? view.pii : null;
  const show = (v: string | undefined, render?: (v: string) => ReactNode) => (v ? (render ? render(v) : v) : '—');
  return (
    <dl className="kv">
      <dt>Phone</dt>
      <dd>{show(pii?.phone, (p) => <a href={`tel:${p.replace(/\s/g, '')}`}>{p}</a>)}</dd>
      <dt>Email</dt>
      <dd>{show(pii?.email)}</dd>
      <dt>Home address</dt>
      <dd className="pre-line">{show(pii?.homeAddress)}</dd>
      <dt>Emergency contact</dt>
      <dd>{show(pii?.emergencyContact)}</dd>
      <dt>ID proof</dt>
      <dd>{pii?.idProofType ? `${pii.idProofType}${pii.idProofNumber ? ` · ${pii.idProofNumber}` : ''}` : '—'}</dd>
    </dl>
  );
}
