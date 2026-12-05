// Shows a payment proof. Proofs are end-to-end encrypted: the ciphertext is fetched with the auth
// header, decrypted in the browser with the PG key, and shown through an object URL: images
// inline, PDFs in a new tab (the CSP does not allow framing blob PDFs).
import { useEffect, useState, type ReactNode } from 'react';
import { filesApi } from '../../../api/files';
import type { RentDue, RentPayment } from '../../../api/types';
import { DueLabel } from '../../../components/DueLabel';
import { IconUpload } from '../../../components/Icons';
import { LockBadge } from '../../../components/Lock';
import { Modal } from '../../../components/Modal';
import { ErrorState, Loading } from '../../../components/States';
import { enumLabel, formatDate, formatPeriod, money } from '../../../lib/format';

interface Loaded {
  url: string;
  type: string;
}

export function ProofModal({
  payment,
  due,
  onClose,
  footer,
}: {
  payment: RentPayment;
  /** The due it pays, when known: names the kind (rent, electricity, internet). */
  due?: RentDue;
  onClose: () => void;
  footer?: ReactNode;
}) {
  const [file, setFile] = useState<Loaded>();
  const [error, setError] = useState<unknown>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    let url: string | undefined;
    setFile(undefined);
    setError(undefined);
    filesApi
      .fetch(payment.proofFileId, ctrl.signal)
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setFile({ url, type: blob.type });
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e);
      });
    return () => {
      ctrl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [payment.proofFileId, tick]);

  const isPdf = file?.type === 'application/pdf';

  return (
    <Modal open wide title={`Proof from ${payment.member.displayName}`} onClose={onClose} footer={footer}>
      <div className="proof">
        <div className="proof__view">
          {error ? (
            <ErrorState error={error} onRetry={() => setTick((t) => t + 1)} title="Could not load the proof" />
          ) : !file ? (
            <Loading rows={1} label="Loading proof" />
          ) : isPdf ? (
            <div className="state">
              <p className="state__title">This proof is a PDF</p>
              <a className="btn btn--primary" href={file.url} target="_blank" rel="noopener">
                <IconUpload size={16} /> Open PDF in a new tab
              </a>
            </div>
          ) : (
            <a href={file.url} target="_blank" rel="noopener" title="Open full size">
              <img src={file.url} alt={`Payment proof for ${formatPeriod(payment.period)}`} className="proof__img" />
            </a>
          )}
        </div>
        <dl className="kv proof__facts">
          <dt>Proof</dt>
          <dd>
            <LockBadge text="End-to-end encrypted" />
          </dd>
          <dt>Amount</dt>
          <dd className="strong">{money(payment.amount)}</dd>
          <dt>Method</dt>
          <dd>{enumLabel(payment.method)}</dd>
          <dt>UTR</dt>
          <dd className="mono">{payment.utr || '—'}</dd>
          <dt>Paid on</dt>
          <dd>{formatDate(payment.paidOn)}</dd>
          <dt>For</dt>
          <dd>
            {due ? <DueLabel due={due} /> : formatPeriod(payment.period)} <span className="muted tiny">(due #{payment.dueId})</span>
          </dd>
          <dt>Member</dt>
          <dd>
            {payment.member.displayName} <span className="mono tiny muted">{payment.member.memberCode}</span>
            {payment.member.room && <span className="muted"> · {payment.member.room}</span>}
          </dd>
        </dl>
      </div>
    </Modal>
  );
}
