// Add or edit a one-off expense. A bill photo is encrypted in the browser before upload.
import { useState, type FormEvent } from 'react';
import { expensesApi } from '../../../api/finance';
import { filesApi } from '../../../api/files';
import { EXPENSE_CATEGORIES, type Expense, type ExpenseCategory, type ExpenseMethod, type ExpenseReq } from '../../../api/types';
import { BusyLabel } from '../../../components/Bits';
import { SelectField, TextArea, TextField } from '../../../components/Field';
import { LockBadge } from '../../../components/Lock';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';
import { useDoneFlash } from '../../../hooks/useAction';
import { today } from '../../../lib/dates';
import { ProofPicker, type PreparedFile } from '../../rent/ProofPicker';
import { fieldErrors, parseRupees } from '../shared';
import { CATEGORY_LABEL, METHOD_LABEL, METHODS } from './expenseBits';

export function ExpenseFormModal({ expense, onClose, onSaved }: { expense: Expense | null; onClose: () => void; onSaved: (e: Expense) => void }) {
  const toast = useToast();
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? 'MAINTENANCE');
  const [title, setTitle] = useState(expense?.title ?? '');
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [vendor, setVendor] = useState(expense?.vendor ?? '');
  const [expenseDate, setExpenseDate] = useState(expense?.expenseDate ?? today());
  const [paid, setPaid] = useState((expense?.status ?? 'PAID') === 'PAID');
  const [paidOn, setPaidOn] = useState(expense?.paidOn ?? today());
  const [method, setMethod] = useState<ExpenseMethod>(expense?.method ?? 'UPI');
  const [note, setNote] = useState(expense?.note ?? '');
  const [file, setFile] = useState<PreparedFile | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [stage, setStage] = useState<'idle' | 'uploading' | 'saving'>('idle');
  const [done, flash] = useDoneFlash();
  const busy = stage !== 'idle';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    const n = parseRupees(amount);
    if (!title.trim()) local.title = 'Say what it was for, like Plumber for 2nd floor';
    if (Number.isNaN(n) || n < 1 || n > 10_000_000) local.amount = 'Enter whole rupees from 1 to 1,00,00,000';
    if (!expenseDate || expenseDate > today()) local.expenseDate = 'Choose a date (not in the future)';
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
      const req: ExpenseReq = {
        category,
        title: title.trim(),
        amount: n,
        vendor: vendor.trim(),
        expenseDate,
        status: paid ? 'PAID' : 'UNPAID',
        note: note.trim(),
      };
      if (paid) {
        req.paidOn = paidOn;
        req.method = method;
      }
      if (billFileId !== undefined) req.billFileId = billFileId;
      const saved = expense ? await expensesApi.update(expense.id, req) : await expensesApi.create(req);
      toast.show(expense ? 'Expense updated' : 'Expense added', 'success');
      flash();
      onSaved(saved);
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) setErrors(fe);
      toast.error(err);
    } finally {
      setStage('idle');
    }
  };

  return (
    <Modal
      open
      title={expense ? 'Edit expense' : 'Add an expense'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="expense-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy} done={done}>
              {stage === 'uploading' ? 'Encrypting photo…' : expense ? 'Save expense' : 'Add expense'}
            </BusyLabel>
          </button>
        </>
      }
    >
      <form id="expense-form" className="form" onSubmit={submit} noValidate>
        {expense?.inventoryMoveId && (
          <p className="notice small">This expense came from an inventory purchase. Its stock is not changed by editing it here.</p>
        )}
        <div className="form-row">
          <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} error={errors.category}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </SelectField>
          <TextField label="Amount (₹)" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} error={errors.amount} required />
        </div>
        <TextField label="What for" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} error={errors.title} required />
        <div className="form-row">
          <TextField label="Paid to (optional)" value={vendor} maxLength={80} onChange={(e) => setVendor(e.target.value)} error={errors.vendor} />
          <TextField label="Date" type="date" max={today()} value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} error={errors.expenseDate} />
        </div>
        <label className="switch">
          <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
          <span>Already paid</span>
        </label>
        {paid && (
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
        )}
        <ProofPicker
          label={expense?.billFileId ? 'Replace bill photo (optional)' : 'Bill photo (optional)'}
          hint="Encrypted on this device before upload."
          value={file}
          onChange={setFile}
          error={errors.billFileId}
        />
        {(file || expense?.billFileId) && <LockBadge text={file ? 'Will be end-to-end encrypted' : 'A bill photo is attached'} />}
        <TextArea label="Note (optional)" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} error={errors.note} />
      </form>
    </Modal>
  );
}
