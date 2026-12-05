// "Record payment" for one recurring bill in one month. The optional bill photo is encrypted in
// the browser (filesApi.upload) before it is uploaded, like rent proofs.
import { useState, type FormEvent } from 'react';
import { ApiError } from '../../../api/client';
import { billsApi } from '../../../api/finance';
import { filesApi } from '../../../api/files';
import type { BillMonthRow, Expense, ExpenseMethod, RecordBillReq } from '../../../api/types';
import { BusyLabel } from '../../../components/Bits';
import { SelectField, TextArea, TextField } from '../../../components/Field';
import { LockBadge } from '../../../components/Lock';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';
import { useDoneFlash } from '../../../hooks/useAction';
import { today } from '../../../lib/dates';
import { formatPeriod, money } from '../../../lib/format';
import { ProofPicker, type PreparedFile } from '../../rent/ProofPicker';
import { fieldErrors, parseRupees } from '../shared';
import { METHOD_LABEL, METHODS } from './expenseBits';

export function RecordBillModal({ row, onClose, onRecorded }: { row: BillMonthRow; onClose: () => void; onRecorded: (e: Expense) => void }) {
  const toast = useToast();
  const { bill } = row;
  const [amount, setAmount] = useState(bill.amountEstimate > 0 ? String(bill.amountEstimate) : '');
  const [paid, setPaid] = useState(true);
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState<ExpenseMethod>('UPI');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<PreparedFile | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<'idle' | 'uploading' | 'saving'>('idle');
  const [done, flash] = useDoneFlash();
  const busy = stage !== 'idle';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    const n = parseRupees(amount);
    if (Number.isNaN(n) || n < 1) local.amount = 'Enter the bill amount in whole rupees';
    if (paid && (!paidOn || paidOn > today())) local.paidOn = 'Choose the date you paid (not in the future)';
    setErrors(local);
    if (Object.keys(local).length) return;
    try {
      let billFileId: number | undefined;
      if (file) {
        setStage('uploading');
        billFileId = (await filesApi.upload(file.blob, file.name)).id;
      }
      setStage('saving');
      const req: RecordBillReq = { period: row.period, amount: n, note: note.trim() || undefined, billFileId };
      if (paid) {
        req.paidOn = paidOn;
        req.method = method;
      }
      const out = await billsApi.record(bill.id, req);
      toast.show(`${bill.name} for ${formatPeriod(row.period)} recorded`, 'success');
      flash();
      onRecorded(out);
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) setErrors(fe);
      if (err instanceof ApiError && err.code === 'CONFLICT') toast.show(`${bill.name} is already recorded for ${formatPeriod(row.period)}.`, 'error');
      else toast.error(err);
    } finally {
      setStage('idle');
    }
  };

  return (
    <Modal
      open
      title={`Record ${bill.name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="record-bill" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy} done={done}>
              {stage === 'uploading' ? 'Encrypting photo…' : paid ? 'Record payment' : 'Record as unpaid'}
            </BusyLabel>
          </button>
        </>
      }
    >
      <form id="record-bill" className="form" onSubmit={submit} noValidate>
        <p className="small ink-2">
          {formatPeriod(row.period)}
          {bill.accountRef && (
            <>
              {' '}
              · <span className="mono">{bill.accountRef}</span>
            </>
          )}
          {bill.amountEstimate > 0 && ` · usually about ${money(bill.amountEstimate)}`}
        </p>
        <TextField label="Amount (₹)" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} required />
        <label className="switch">
          <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
          <span>Already paid</span>
        </label>
        {paid ? (
          <div className="form-row">
            <TextField label="Paid on" type="date" max={today()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} error={errors.paidOn} />
            <SelectField label="Method" value={method} onChange={(e) => setMethod(e.target.value as ExpenseMethod)} error={errors.method}>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {METHOD_LABEL[m]}
                </option>
              ))}
            </SelectField>
          </div>
        ) : (
          <p className="small muted">It is saved as unpaid; mark it paid from the expenses list later.</p>
        )}
        <ProofPicker
          label="Bill photo (optional)"
          hint="A photo or PDF of the bill or receipt. It is encrypted on this device before upload."
          value={file}
          onChange={setFile}
          error={errors.billFileId}
        />
        {file && <LockBadge text="Will be end-to-end encrypted" />}
        <TextArea label="Note (optional)" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
      </form>
    </Modal>
  );
}
