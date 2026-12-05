// The PG's recurring bills (EB connection, broadband, water, LPG, staff salary): add and edit.
import { useState, type FormEvent } from 'react';
import { billsApi } from '../../../api/finance';
import { EXPENSE_CATEGORIES, type Bill, type BillReq, type ExpenseCategory } from '../../../api/types';
import { BusyLabel, Chip } from '../../../components/Bits';
import { SelectField, TextField } from '../../../components/Field';
import { IconEdit, IconPlus, IconReceipt } from '../../../components/Icons';
import { Modal } from '../../../components/Modal';
import { AsyncView, EmptyState } from '../../../components/States';
import { useToast } from '../../../components/Toasts';
import { useDoneFlash } from '../../../hooks/useAction';
import { useAsync } from '../../../hooks/useAsync';
import { money } from '../../../lib/format';
import { fieldErrors, parseRupees } from '../shared';
import { CATEGORY_LABEL, categoryIcon, ordinal } from './expenseBits';

const REF_HINT: Partial<Record<ExpenseCategory, string>> = {
  ELECTRICITY: 'EB consumer number from the bill',
  INTERNET: 'Fibre / broadband account ID',
  WATER: 'Water connection or tanker number',
  GAS: 'LPG consumer number',
};

function BillFormModal({ bill, onClose, onSaved }: { bill: Bill | null; onClose: () => void; onSaved: (b: Bill) => void }) {
  const toast = useToast();
  const [name, setName] = useState(bill?.name ?? '');
  const [category, setCategory] = useState<ExpenseCategory>(bill?.category ?? 'ELECTRICITY');
  const [vendor, setVendor] = useState(bill?.vendor ?? '');
  const [accountRef, setAccountRef] = useState(bill?.accountRef ?? '');
  const [estimate, setEstimate] = useState(bill && bill.amountEstimate > 0 ? String(bill.amountEstimate) : '');
  const [dueDay, setDueDay] = useState(String(bill?.dueDay ?? 5));
  const [active, setActive] = useState(bill?.active ?? true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, flash] = useDoneFlash();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    const est = estimate.trim() === '' ? 0 : parseRupees(estimate);
    const day = Number(dueDay);
    if (!name.trim()) local.name = 'Name the bill, like EB main connection';
    if (Number.isNaN(est)) local.amountEstimate = 'Enter whole rupees, or leave it blank';
    if (!Number.isInteger(day) || day < 1 || day > 28) local.dueDay = 'Pick a day from 1 to 28';
    setErrors(local);
    if (Object.keys(local).length) return;
    const req: BillReq = { name: name.trim(), category, vendor: vendor.trim(), accountRef: accountRef.trim(), amountEstimate: est, dueDay: day, active };
    setBusy(true);
    try {
      const saved = bill ? await billsApi.update(bill.id, req) : await billsApi.create(req);
      toast.show(bill ? `${saved.name} updated` : `${saved.name} added`, 'success');
      flash();
      onSaved(saved);
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) setErrors(fe);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title={bill ? `Edit ${bill.name}` : 'Add a recurring bill'}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="bill-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy} done={done}>
              {bill ? 'Save bill' : 'Add bill'}
            </BusyLabel>
          </button>
        </>
      }
    >
      <form id="bill-form" className="form" onSubmit={submit} noValidate>
        <TextField label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="EB main connection" error={errors.name} required />
        <div className="form-row">
          <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory)} error={errors.category}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </SelectField>
          <TextField label="Vendor (optional)" value={vendor} maxLength={80} onChange={(e) => setVendor(e.target.value)} placeholder="TANGEDCO, ACT Fibernet…" error={errors.vendor} />
        </div>
        <TextField
          label="Account reference (optional)"
          value={accountRef}
          maxLength={80}
          onChange={(e) => setAccountRef(e.target.value)}
          hint={REF_HINT[category] ?? 'Any number you need when paying'}
          error={errors.accountRef}
          className="mono-input"
        />
        <div className="form-row">
          <TextField label="Usual amount (₹, optional)" inputMode="numeric" value={estimate} onChange={(e) => setEstimate(e.target.value)} error={errors.amountEstimate} />
          <TextField label="Due day" type="number" min={1} max={28} value={dueDay} onChange={(e) => setDueDay(e.target.value)} hint="Day of the month, 1 to 28" error={errors.dueDay} />
        </div>
        <label className="switch">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <span>Active (shows up every month)</span>
        </label>
      </form>
    </Modal>
  );
}

export function BillsManagePanel({ autoAdd }: { autoAdd?: boolean }) {
  const bills = useAsync(() => billsApi.list(), []);
  const [form, setForm] = useState<{ bill: Bill | null } | null>(autoAdd ? { bill: null } : null);

  const saved = (b: Bill) => {
    bills.setData((prev) => (prev?.some((x) => x.id === b.id) ? prev.map((x) => (x.id === b.id ? b : x)) : [...(prev ?? []), b]));
    setForm(null);
  };

  return (
    <div className="stack">
      <div className="row row--between">
        <p className="small muted">Bills you pay every month. Each one shows up on the month view with its due day.</p>
        <button type="button" className="btn btn--primary" onClick={() => setForm({ bill: null })}>
          <IconPlus size={18} /> Add bill
        </button>
      </div>
      <AsyncView
        state={bills}
        empty={
          <EmptyState title="No recurring bills yet" icon={<IconReceipt size={28} />}>
            Start with your EB connection and broadband.
          </EmptyState>
        }
      >
        {(list) => (
          <ul className="bill-list">
            {list.map((b) => (
              <li key={b.id} className={`bill-row ${b.active ? '' : 'bill-row--inactive'}`}>
                <span className="bill-row__icon" aria-hidden="true">
                  {categoryIcon(b.category, 20)}
                </span>
                <div className="grow stack-sm bill-row__main">
                  <div className="row">
                    <p className="strong">{b.name}</p>
                    {!b.active && <Chip>Inactive</Chip>}
                  </div>
                  <p className="small muted">
                    {CATEGORY_LABEL[b.category]}
                    {b.vendor && ` · ${b.vendor}`} · due on the {ordinal(b.dueDay)}
                  </p>
                  {b.accountRef && <p className="small mono">{b.accountRef}</p>}
                </div>
                <div className="bill-row__side">
                  <span className="strong num">{b.amountEstimate > 0 ? `~${money(b.amountEstimate)}` : '—'}</span>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setForm({ bill: b })} aria-label={`Edit ${b.name}`}>
                    <IconEdit size={16} /> Edit
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </AsyncView>
      {form && <BillFormModal bill={form.bill} onClose={() => setForm(null)} onSaved={saved} />}
    </div>
  );
}
