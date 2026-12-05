// "Upload payment proof": compress → POST /api/files → POST /api/rent/payments.
import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { filesApi } from '../../api/files';
import { rentApi } from '../../api/rent';
import type { RentDue, RentPayment } from '../../api/types';
import { SelectField, TextField } from '../../components/Field';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toasts';
import { today } from '../../lib/dates';
import { dueTitle } from '../../components/DueLabel';
import { money } from '../../lib/format';
import { ProofPicker, type PreparedFile } from './ProofPicker';

const METHODS: { value: RentPayment['method']; label: string }[] = [
  { value: 'UPI', label: 'UPI (GPay, PhonePe, Paytm…)' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer (NEFT / IMPS)' },
  { value: 'CASH', label: 'Cash (photo of the receipt)' },
  { value: 'CHEQUE', label: 'Cheque' },
];

/** Methods that always carry a bank / UPI reference. A cheque number is optional; cash has none. */
const UTR_REQUIRED: ReadonlySet<RentPayment['method']> = new Set(['UPI', 'BANK_TRANSFER']);

/** What can still be paid on a due: unpaid amount minus proofs already waiting for review. */
function remaining(d: RentDue, payments: RentPayment[]): number {
  const pending = payments.filter((p) => p.dueId === d.id && p.status === 'PENDING').reduce((sum, p) => sum + p.amount, 0);
  return Math.max(0, d.amount - d.paid - pending);
}

export function PaymentForm({
  open,
  dues,
  payments = [],
  initialDueId,
  onClose,
  onSubmitted,
}: {
  open: boolean;
  dues: RentDue[];
  /** The member's payments, so proofs awaiting review count against the balance. */
  payments?: RentPayment[];
  initialDueId: number | null;
  onClose: () => void;
  onSubmitted: (p: RentPayment) => void;
}) {
  const toast = useToast();
  const unpaid = dues.filter((d) => d.status !== 'PAID');
  const first = unpaid.find((d) => d.id === initialDueId) ?? unpaid[0];
  const [dueId, setDueId] = useState<number | undefined>(first?.id);
  const [amount, setAmount] = useState(first ? String(remaining(first, payments)) : '');
  const [method, setMethod] = useState<RentPayment['method']>('UPI');
  const due = dues.find((d) => d.id === dueId);
  const maxAmount = due ? remaining(due, payments) : undefined;
  const [utr, setUtr] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [file, setFile] = useState<PreparedFile | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<'idle' | 'uploading' | 'saving'>('idle');

  const chooseDue = (id: number) => {
    setDueId(id);
    const d = dues.find((x) => x.id === id);
    if (d) setAmount(String(remaining(d, payments)));
    setErrors((e) => ({ ...e, dueId: '', amount: '' }));
  };

  const chooseMethod = (m: RentPayment['method']) => {
    setMethod(m);
    if (m === 'CASH') setUtr('');
    setErrors((e) => ({ ...e, utr: '' }));
  };

  const validate = (): Record<string, string> => {
    const e: Record<string, string> = {};
    const n = Number(amount);
    if (!dueId) e.dueId = 'Choose which due this pays';
    if (!Number.isInteger(n) || n <= 0) e.amount = 'Enter the amount in whole rupees';
    else if (maxAmount !== undefined && maxAmount <= 0) e.amount = 'Nothing left to pay on this due (proofs already sent are waiting for review)';
    else if (maxAmount !== undefined && n > maxAmount) e.amount = `At most ${money(maxAmount)} is left to pay on this due`;
    if (UTR_REQUIRED.has(method) && utr.trim().length < 6) e.utr = 'Enter the UTR / reference number from your payment app';
    if (!paidOn || paidOn > today()) e.paidOn = 'Choose the date you paid (not in the future)';
    if (!file) e.file = 'Attach the UPI screenshot or a photo of the receipt';
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const local = validate();
    setErrors(local);
    if (Object.values(local).some(Boolean) || !file || !dueId) return;
    try {
      setStage('uploading');
      const ref = await filesApi.upload(file.blob, file.name);
      setStage('saving');
      const payment = await rentApi.submitPayment({
        dueId,
        amount: Number(amount),
        method,
        utr: method === 'CASH' ? '' : utr.trim().toUpperCase(),
        paidOn,
        proofFileId: ref.id,
      });
      toast.show('Proof sent. Your manager will verify it soon.', 'success');
      onSubmitted(payment);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DUPLICATE_UTR') {
        setErrors({ utr: 'This UTR was already submitted. Check the number, or look in your payment history below.' });
      } else if (e instanceof ApiError && e.status === 422 && Object.keys(e.errors).length > 0) {
        // Field errors (e.g. amount above the remaining balance) show next to their fields.
        setErrors(e.errors);
        const fields = new Set(['dueId', 'amount', 'method', 'utr', 'paidOn', 'file', 'proofFileId']);
        if (Object.keys(e.errors).some((k) => !fields.has(k))) toast.error(e);
      } else {
        toast.error(e);
      }
    } finally {
      setStage('idle');
    }
  };

  const busy = stage !== 'idle';

  return (
    <Modal
      open={open}
      title="Upload payment proof"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="payment-form" className="btn btn--primary" disabled={busy || unpaid.length === 0}>
            {stage === 'uploading' ? 'Uploading proof…' : stage === 'saving' ? 'Submitting…' : 'Submit for verification'}
          </button>
        </>
      }
    >
      {unpaid.length === 0 ? (
        <p>You have no unpaid dues right now.</p>
      ) : (
        <form id="payment-form" className="form" onSubmit={submit} noValidate>
          <SelectField label="Paying for" value={dueId ?? ''} onChange={(e) => chooseDue(Number(e.target.value))} error={errors.dueId}>
            {unpaid.map((d) => (
              <option key={d.id} value={d.id}>
                {dueTitle(d)}
                {d.note && d.kind !== 'EB' && d.kind !== 'INTERNET' ? ` · ${d.note}` : ''} · {money(remaining(d, payments))} left
              </option>
            ))}
          </SelectField>
          {due?.note && (due.kind === 'EB' || due.kind === 'INTERNET') && <p className="small muted due-note-hint">{due.note}</p>}
          <div className="form-row">
            <TextField
              label="Amount paid (₹)"
              type="number"
              inputMode="numeric"
              min={1}
              max={maxAmount && maxAmount > 0 ? maxAmount : undefined}
              step={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              hint={maxAmount !== undefined && !errors.amount ? `Up to ${money(maxAmount)}` : undefined}
              error={errors.amount}
              required
            />
            <TextField label="Paid on" type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} error={errors.paidOn} required />
          </div>
          <SelectField label="Method" value={method} onChange={(e) => chooseMethod(e.target.value as RentPayment['method'])} error={errors.method}>
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </SelectField>
          {method !== 'CASH' && (
            <TextField
              label={method === 'CHEQUE' ? 'Cheque number (optional)' : 'UTR / reference number'}
              value={utr}
              onChange={(e) => setUtr(e.target.value)}
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={40}
              hint={method === 'UPI' ? 'The 12-digit UPI reference shown in your payment app after paying.' : undefined}
              error={errors.utr}
              required={UTR_REQUIRED.has(method)}
            />
          )}
          <ProofPicker
            label="Proof"
            hint="UPI screenshot, bank confirmation, or a photo of the hand-written receipt."
            value={file}
            onChange={setFile}
            error={errors.file ?? errors.proofFileId}
          />
        </form>
      )}
    </Modal>
  );
}
