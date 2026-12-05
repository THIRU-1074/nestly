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
import { formatPeriod, money } from '../../lib/format';
import { ProofPicker, type PreparedFile } from './ProofPicker';

const METHODS: { value: RentPayment['method']; label: string }[] = [
  { value: 'UPI', label: 'UPI (GPay, PhonePe, Paytm…)' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer (NEFT / IMPS)' },
  { value: 'CASH', label: 'Cash (photo of the receipt)' },
  { value: 'CHEQUE', label: 'Cheque' },
];

function remaining(d: RentDue): number {
  return Math.max(0, d.amount - d.paid);
}

export function PaymentForm({
  open,
  dues,
  initialDueId,
  onClose,
  onSubmitted,
}: {
  open: boolean;
  dues: RentDue[];
  initialDueId: number | null;
  onClose: () => void;
  onSubmitted: (p: RentPayment) => void;
}) {
  const toast = useToast();
  const unpaid = dues.filter((d) => d.status !== 'PAID');
  const first = unpaid.find((d) => d.id === initialDueId) ?? unpaid[0];
  const [dueId, setDueId] = useState<number | undefined>(first?.id);
  const [amount, setAmount] = useState(first ? String(remaining(first)) : '');
  const [method, setMethod] = useState<RentPayment['method']>('UPI');
  const [utr, setUtr] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [file, setFile] = useState<PreparedFile | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<'idle' | 'uploading' | 'saving'>('idle');

  const chooseDue = (id: number) => {
    setDueId(id);
    const d = dues.find((x) => x.id === id);
    if (d) setAmount(String(remaining(d)));
  };

  const validate = (): Record<string, string> => {
    const e: Record<string, string> = {};
    const n = Number(amount);
    if (!dueId) e.dueId = 'Choose which due this pays';
    if (!Number.isInteger(n) || n <= 0) e.amount = 'Enter the amount in whole rupees';
    if (method !== 'CASH' && utr.trim().length < 6) e.utr = 'Enter the UTR / reference number from your payment app';
    if (!paidOn || paidOn > today()) e.paidOn = 'Choose the date you paid (not in the future)';
    if (!file) e.file = 'Attach the UPI screenshot or a photo of the receipt';
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const local = validate();
    setErrors(local);
    if (Object.keys(local).length || !file || !dueId) return;
    try {
      setStage('uploading');
      const ref = await filesApi.upload(file.blob, file.name);
      setStage('saving');
      const payment = await rentApi.submitPayment({
        dueId,
        amount: Number(amount),
        method,
        utr: method === 'CASH' ? utr.trim() : utr.trim().toUpperCase(),
        paidOn,
        proofFileId: ref.id,
      });
      toast.show('Proof sent. Your manager will verify it soon.', 'success');
      onSubmitted(payment);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DUPLICATE_UTR') {
        setErrors({ utr: 'This UTR was already submitted. Check the number, or look in your payment history below.' });
      } else if (e instanceof ApiError && e.status === 422) {
        setErrors(e.errors);
        toast.error(e);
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
                {formatPeriod(d.period)}
                {d.note ? ` · ${d.note}` : ''} · {money(remaining(d))} left
              </option>
            ))}
          </SelectField>
          <div className="form-row">
            <TextField
              label="Amount paid (₹)"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              error={errors.amount}
              required
            />
            <TextField label="Paid on" type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} error={errors.paidOn} required />
          </div>
          <SelectField label="Method" value={method} onChange={(e) => setMethod(e.target.value as RentPayment['method'])} error={errors.method}>
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </SelectField>
          <TextField
            label={method === 'CASH' ? 'Receipt number (optional)' : 'UTR / reference number'}
            value={utr}
            onChange={(e) => setUtr(e.target.value)}
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={40}
            hint={method === 'UPI' ? 'The 12-digit UPI reference shown in your payment app after paying.' : undefined}
            error={errors.utr}
          />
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
