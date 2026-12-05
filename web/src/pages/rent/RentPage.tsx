import { useState } from 'react';
import { rentApi } from '../../api/rent';
import type { MyRent, RentDue, RentPayment } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { Card, CopyButton, PageHeader, StatusChip } from '../../components/Bits';
import { DueLabel, dueTitle } from '../../components/DueLabel';
import { openFileInNewTab } from '../../components/FileView';
import { IconImage, IconRent, IconUpload } from '../../components/Icons';
import { LockBadge } from '../../components/Lock';
import { AsyncView, EmptyState } from '../../components/States';
import { useToast } from '../../components/Toasts';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { enumLabel, formatDate, formatDateTime, formatPeriod, money } from '../../lib/format';
import { PaymentForm } from './PaymentForm';

function upiLink(upiId: string, payee: string, amount: number): string {
  const q = new URLSearchParams({ pa: upiId, pn: payee, cu: 'INR' });
  if (amount > 0) q.set('am', String(amount));
  return `upi://pay?${q.toString()}`;
}

function Summary({ rent, pgName, onPay }: { rent: MyRent; pgName: string; onPay: () => void }) {
  const clear = rent.outstanding <= 0;
  return (
    <section className={`rent-hero ${clear ? 'rent-hero--clear' : ''}`} aria-label="Rent summary">
      <p className="rent-hero__label">{clear ? 'All paid up' : 'Outstanding'}</p>
      <p className="rent-hero__amount num">{money(Math.max(0, rent.outstanding))}</p>
      {rent.upiId ? (
        <div className="rent-hero__upi">
          <span className="small">Pay to UPI</span>
          <span className="mono strong rent-hero__upi-id">{rent.upiId}</span>
          <CopyButton text={rent.upiId} label="Copy UPI ID" />
        </div>
      ) : (
        <p className="small">Your PG has not added a UPI ID yet. Ask your manager how to pay.</p>
      )}
      <div className="row">
        {!clear && rent.upiId && (
          <a className="btn btn--soft" href={upiLink(rent.upiId, pgName, rent.outstanding)}>
            Open UPI app
          </a>
        )}
        <button type="button" className="btn btn--primary" onClick={onPay} disabled={clear}>
          <IconUpload size={18} /> Upload payment proof
        </button>
      </div>
    </section>
  );
}

function DuesList({ dues, onPay }: { dues: RentDue[]; onPay: (d: RentDue) => void }) {
  if (dues.length === 0) {
    return (
      <EmptyState title="No dues yet" icon={<IconRent size={28} />}>
        Monthly rent shows up here once your PG generates it.
      </EmptyState>
    );
  }
  return (
    <ul className="list">
      {dues.map((d) => (
        <li key={d.id} className="list__item">
          <div className="grow">
            <p className="list__title">
              <DueLabel due={d} />
            </p>
            <p className="small muted due-meta">
              Due {formatDate(d.dueDate, { day: 'numeric', month: 'short' })}
              {d.paid > 0 && d.status !== 'PAID' && ` · ${money(d.paid)} received`}
            </p>
          </div>
          <div className="stack-sm" style={{ alignItems: 'flex-end' }}>
            <span className="strong num">{money(d.amount)}</span>
            <StatusChip status={d.status} />
          </div>
          {d.status !== 'PAID' && (
            <button type="button" className="btn btn--soft btn--sm" onClick={() => onPay(d)} aria-label={`Pay ${dueTitle(d)}`}>
              Pay
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function History({ payments, dues }: { payments: RentPayment[]; dues: RentDue[] }) {
  const toast = useToast();
  if (payments.length === 0) {
    return <EmptyState title="No payments submitted">Proofs you upload appear here with their verification status.</EmptyState>;
  }
  return (
    <ul className="list">
      {payments.map((p) => {
        const due = dues.find((d) => d.id === p.dueId);
        return (
        <li key={p.id} className="list__item list__item--top">
          <div className="grow stack-sm">
            <div className="row row--between">
              <p className="list__title num">{money(p.amount)}</p>
              <StatusChip status={p.status} />
            </div>
            <p className="small muted">
              {due ? dueTitle(due) : formatPeriod(p.period)} · {enumLabel(p.method)} · paid {formatDate(p.paidOn, { day: 'numeric', month: 'short' })}
              {p.utr && (
                <>
                  {' '}
                  · UTR <span className="mono">{p.utr}</span>
                </>
              )}
            </p>
            {p.status === 'REJECTED' && p.rejectReason && (
              <p className="reject-reason">
                <strong>Rejected:</strong> {p.rejectReason}
              </p>
            )}
            {p.status === 'APPROVED' && p.reviewedBy && <p className="small muted">Verified by {p.reviewedBy.displayName}</p>}
            <div className="row">
              <span className="tiny muted">Submitted {formatDateTime(p.createdAt)}</span>
              <button
                type="button"
                className="link-btn small"
                onClick={() => openFileInNewTab(p.proofFileId).catch((e: unknown) => toast.error(e))}
              >
                <IconImage size={14} /> View proof
              </button>
              <LockBadge />
            </div>
          </div>
        </li>
        );
      })}
    </ul>
  );
}

export default function RentPage() {
  useTitle('Rent');
  const me = useMe();
  const rent = useAsync(() => rentApi.mine(), []);
  const [payFor, setPayFor] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);

  const openForm = (dueId: number | null) => {
    setPayFor(dueId);
    setFormKey((k) => k + 1);
    setFormOpen(true);
  };

  return (
    <div className="stack-lg">
      <PageHeader title="Rent" subtitle="Pay by UPI, then upload the screenshot. Your manager verifies it." />
      <AsyncView state={rent} rows={4}>
        {(data) => (
          <>
            <Summary rent={data} pgName={me.pg?.name ?? 'PG'} onPay={() => openForm(null)} />
            <div className="grid-2">
              <Card title="Dues">
                <DuesList dues={data.dues} onPay={(d) => openForm(d.id)} />
              </Card>
              <Card title="Payment history">
                <History payments={data.payments} dues={data.dues} />
              </Card>
            </div>
            <PaymentForm
              key={formKey}
              open={formOpen}
              dues={data.dues}
              payments={data.payments}
              initialDueId={payFor}
              onClose={() => setFormOpen(false)}
              onSubmitted={(p) => {
                setFormOpen(false);
                rent.setData((r) => (r ? { ...r, payments: [p, ...r.payments] } : r));
                rent.reload();
              }}
            />
          </>
        )}
      </AsyncView>
    </div>
  );
}
