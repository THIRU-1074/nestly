// Payments waiting for verification: check the proof against the bank / UPI app, then approve or
// reject with a reason the resident will see.
import { useState } from 'react';
import { rentApi } from '../../../api/rent';
import type { RentDue, RentPayment } from '../../../api/types';
import { Avatar, Chip } from '../../../components/Bits';
import { DueLabel } from '../../../components/DueLabel';
import { TextArea } from '../../../components/Field';
import { IconCheck, IconClose, IconImage } from '../../../components/Icons';
import { Modal } from '../../../components/Modal';
import { AsyncView, EmptyState } from '../../../components/States';
import { useAction } from '../../../hooks/useAction';
import { useAsync } from '../../../hooks/useAsync';
import { enumLabel, formatDate, formatPeriod, money, timeAgo } from '../../../lib/format';
import { ProofModal } from './ProofModal';

export function PaymentQueue({ onDecided }: { onDecided: () => void }) {
  const queue = useAsync(() => rentApi.payments('PENDING'), []);
  // RentPayment carries only dueId, so look the dues up (one call per month in the queue) to name
  // each payment's kind: rent, electricity, internet or an extra charge.
  const periods = [...new Set((queue.data ?? []).map((p) => p.period))].sort().join(',');
  const dues = useAsync(async () => {
    const map = new Map<number, RentDue>();
    if (!periods) return map;
    const lists = await Promise.all(periods.split(',').map((period) => rentApi.dues({ period })));
    for (const d of lists.flat()) map.set(d.id, d);
    return map;
  }, [periods]);
  const forLabel = (p: RentPayment) => {
    const d = dues.data?.get(p.dueId);
    return d ? <DueLabel due={d} /> : formatPeriod(p.period);
  };
  const { busy, run } = useAction();
  const [viewing, setViewing] = useState<RentPayment | null>(null);
  const [rejecting, setRejecting] = useState<RentPayment | null>(null);
  const [reason, setReason] = useState('');

  const remove = (p: RentPayment) => {
    queue.setData((list) => list?.filter((x) => x.id !== p.id));
    onDecided();
  };

  const approve = async (p: RentPayment) => {
    const out = await run(() => rentApi.approve(p.id), `${money(p.amount)} from ${p.member.displayName} approved`);
    if (out) {
      remove(p);
      setViewing(null);
    }
  };

  const reject = async () => {
    if (!rejecting || !reason.trim()) return;
    const p = rejecting;
    const out = await run(() => rentApi.reject(p.id, reason.trim()), 'Payment rejected. The resident sees your reason.');
    if (out) {
      remove(p);
      setRejecting(null);
      setViewing(null);
      setReason('');
    }
  };

  const actions = (p: RentPayment) => (
    <>
      <button type="button" className="btn btn--danger-ghost btn--sm" onClick={() => setRejecting(p)} disabled={busy}>
        <IconClose size={16} /> Reject
      </button>
      <button type="button" className="btn btn--good btn--sm" onClick={() => void approve(p)} disabled={busy}>
        <IconCheck size={16} /> Approve
      </button>
    </>
  );

  return (
    <>
      <AsyncView
        state={queue}
        empty={
          <EmptyState title="Nothing to verify" icon={<IconCheck size={28} />}>
            When a resident uploads a payment proof, it lands here for you to check.
          </EmptyState>
        }
      >
        {(list) => (
          <ul className="pay-queue">
            {list.map((p) => (
              <li key={p.id} className="card pay-card">
                <div className="row row--nowrap">
                  <Avatar name={p.member.displayName} size={40} />
                  <div className="grow">
                    <p className="strong">
                      {p.member.displayName} <span className="mono tiny muted">{p.member.memberCode}</span>
                    </p>
                    <p className="tiny muted">
                      {p.member.room ? `Room ${p.member.room} · ` : ''}submitted {timeAgo(p.createdAt)}
                    </p>
                  </div>
                  <p className="pay-card__amount num">{money(p.amount)}</p>
                </div>
                <dl className="kv pay-card__facts">
                  <dt>For</dt>
                  <dd>
                    {forLabel(p)} <span className="tiny muted">due #{p.dueId}</span>
                  </dd>
                  <dt>Method</dt>
                  <dd>
                    <Chip>{enumLabel(p.method)}</Chip>
                  </dd>
                  <dt>UTR</dt>
                  <dd className="mono">{p.utr || '—'}</dd>
                  <dt>Paid on</dt>
                  <dd>{formatDate(p.paidOn)}</dd>
                </dl>
                <div className="row row--between">
                  <button type="button" className="btn btn--soft btn--sm" onClick={() => setViewing(p)}>
                    <IconImage size={16} /> View proof
                  </button>
                  <div className="row">{actions(p)}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AsyncView>

      {viewing && !rejecting && (
        <ProofModal payment={viewing} due={dues.data?.get(viewing.dueId)} onClose={() => setViewing(null)} footer={actions(viewing)} />
      )}

      <Modal
        open={rejecting !== null}
        title="Reject payment"
        onClose={() => setRejecting(null)}
        footer={
          <>
            <button type="button" className="btn btn--ghost" onClick={() => setRejecting(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn--danger" onClick={() => void reject()} disabled={busy || !reason.trim()}>
              Reject payment
            </button>
          </>
        }
      >
        {rejecting && (
          <div className="stack">
            <p className="ink-2">
              {money(rejecting.amount)} from {rejecting.member.displayName} for {formatPeriod(rejecting.period)}. Tell them what is
              wrong so they can upload a correct proof.
            </p>
            <TextArea
              label="Reason (shown to the resident)"
              rows={3}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="UTR not found in our account statement / amount does not match"
              required
            />
          </div>
        )}
      </Modal>
    </>
  );
}
