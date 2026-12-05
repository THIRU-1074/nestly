// Every expense, filterable by date range, category and status: add, edit, mark paid, delete
// (refused for expenses created by an inventory purchase), and open the encrypted bill photo.
import { useState } from 'react';
import { ApiError } from '../../../api/client';
import { expensesApi } from '../../../api/finance';
import { EXPENSE_CATEGORIES, type Expense, type ExpenseCategory } from '../../../api/types';
import { Chip, CountUp, StatTile, StatusChip } from '../../../components/Bits';
import { SelectField, TextField } from '../../../components/Field';
import { FileModal } from '../../../components/FileView';
import { IconBox, IconCheck, IconEdit, IconImage, IconPlus, IconReceipt, IconTrash } from '../../../components/Icons';
import { ConfirmDialog, Modal } from '../../../components/Modal';
import { AsyncView, EmptyState } from '../../../components/States';
import { useToast } from '../../../components/Toasts';
import { useAction } from '../../../hooks/useAction';
import { useAsync } from '../../../hooks/useAsync';
import { today } from '../../../lib/dates';
import { formatDate, money } from '../../../lib/format';
import { currentPeriod } from '../shared';
import { CATEGORY_LABEL, CategoryChip, METHOD_LABEL } from './expenseBits';
import { ExpenseFormModal } from './ExpenseFormModal';

export function ExpensesPanel() {
  const toast = useToast();
  const [from, setFrom] = useState(`${currentPeriod()}-01`);
  const [to, setTo] = useState(today());
  const [category, setCategory] = useState<ExpenseCategory | ''>('');
  const [status, setStatus] = useState<Expense['status'] | ''>('');
  const list = useAsync((signal) => expensesApi.list({ from, to, category, status }, signal), [from, to, category, status]);
  const [form, setForm] = useState<{ expense: Expense | null } | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [linked, setLinked] = useState<Expense | null>(null);
  const [viewing, setViewing] = useState<Expense | null>(null);
  const { busy, run } = useAction();

  const rows = list.data ?? [];
  const paidTotal = rows.filter((e) => e.status === 'PAID').reduce((n, e) => n + e.amount, 0);
  const unpaidTotal = rows.filter((e) => e.status === 'UNPAID').reduce((n, e) => n + e.amount, 0);

  const upsert = (e: Expense) =>
    list.setData((prev) => (prev?.some((x) => x.id === e.id) ? prev.map((x) => (x.id === e.id ? e : x)) : [e, ...(prev ?? [])]));

  const markPaid = async (e: Expense) => {
    const out = await run(() => expensesApi.update(e.id, { status: 'PAID', paidOn: today() }), `${e.title} marked paid`);
    if (out) upsert(out);
  };

  const askDelete = (e: Expense) => (e.inventoryMoveId ? setLinked(e) : setDeleting(e));

  const doDelete = async () => {
    if (!deleting) return;
    const e = deleting;
    try {
      const out = await run(async () => {
        try {
          return await expensesApi.remove(e.id);
        } catch (err) {
          if (err instanceof ApiError && err.status === 409) {
            setLinked(e);
            return undefined;
          }
          throw err;
        }
      });
      if (out === null) {
        list.setData((prev) => prev?.filter((x) => x.id !== e.id));
        toast.show('Expense deleted', 'success');
      }
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="stack">
      <div className="filter-grid manage-filters">
        <TextField label="From" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        <TextField label="To" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value as ExpenseCategory | '')}>
          <option value="">All categories</option>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </SelectField>
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value as Expense['status'] | '')}>
          <option value="">Paid and unpaid</option>
          <option value="PAID">Paid</option>
          <option value="UNPAID">Unpaid</option>
        </SelectField>
        <button type="button" className="btn btn--primary filter-grid__action" onClick={() => setForm({ expense: null })}>
          <IconPlus size={18} /> Add expense
        </button>
      </div>

      {list.data && rows.length > 0 && (
        <div className="tiles">
          <StatTile label="Paid in this range" value={<CountUp value={paidTotal} format={money} />} hint={`${rows.length} expenses`} />
          <StatTile label="Unpaid" value={money(unpaidTotal)} tone={unpaidTotal ? 'warn' : undefined} />
        </div>
      )}

      <AsyncView
        state={list}
        empty={
          <EmptyState title="No expenses here" icon={<IconReceipt size={28} />}>
            {category || status ? 'Try another category or status, or widen the dates.' : 'Add what you spend on repairs, staff and supplies to see your real profit.'}
          </EmptyState>
        }
      >
        {(items) => (
          <div className="table-wrap">
            <table className="table rtable expense-table">
              <thead>
                <tr>
                  <th scope="col">Expense</th>
                  <th scope="col">Category</th>
                  <th scope="col">Date</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id}>
                    <td className="rtable__main">
                      <span className="strong">{e.title}</span>
                      {e.vendor && <span className="small muted"> · {e.vendor}</span>}
                      {e.inventoryMoveId && (
                        <span className="row tiny muted">
                          <IconBox size={12} /> From an inventory purchase
                        </span>
                      )}
                      {e.note && <span className="tiny muted expense-table__note">{e.note}</span>}
                    </td>
                    <td data-label="Category">
                      <CategoryChip category={e.category} />
                    </td>
                    <td data-label="Date" className="nowrap">
                      {formatDate(e.expenseDate, { day: 'numeric', month: 'short', year: 'numeric' })}
                    </td>
                    <td data-label="Amount" className="num strong">
                      {money(e.amount)}
                    </td>
                    <td data-label="Status">
                      <span className="row row--nowrap">
                        <StatusChip status={e.status} />
                        {e.status === 'PAID' && e.method && <Chip>{METHOD_LABEL[e.method]}</Chip>}
                      </span>
                    </td>
                    <td className="expense-table__actions">
                      <div className="row row--end row--nowrap">
                        {e.billFileId && (
                          <button type="button" className="icon-btn icon-btn--sm" onClick={() => setViewing(e)} aria-label={`View bill photo for ${e.title}`} title="Bill photo">
                            <IconImage size={18} />
                          </button>
                        )}
                        {e.status === 'UNPAID' && (
                          <button type="button" className="icon-btn icon-btn--sm" onClick={() => void markPaid(e)} disabled={busy} aria-label={`Mark ${e.title} paid`} title="Mark paid">
                            <IconCheck size={18} />
                          </button>
                        )}
                        <button type="button" className="icon-btn icon-btn--sm" onClick={() => setForm({ expense: e })} aria-label={`Edit ${e.title}`} title="Edit">
                          <IconEdit size={18} />
                        </button>
                        <button type="button" className="icon-btn icon-btn--sm" onClick={() => askDelete(e)} aria-label={`Delete ${e.title}`} title="Delete">
                          <IconTrash size={18} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncView>

      {form && (
        <ExpenseFormModal
          expense={form.expense}
          onClose={() => setForm(null)}
          onSaved={(e) => {
            upsert(e);
            setForm(null);
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Delete “${deleting.title}”?` : 'Delete expense'}
        message={<p>{deleting ? `${money(deleting.amount)} is removed from your expenses and finance summary. This is recorded in the audit log.` : ''}</p>}
        confirmLabel="Delete expense"
        danger
        busy={busy}
        onConfirm={() => void doDelete()}
        onClose={() => setDeleting(null)}
      />

      <Modal
        open={linked !== null}
        title="This expense cannot be deleted"
        onClose={() => setLinked(null)}
        footer={
          <button type="button" className="btn btn--primary" onClick={() => setLinked(null)}>
            OK
          </button>
        }
      >
        <div className="prose">
          <p>
            <strong>{linked?.title}</strong> was created by an inventory purchase, so it stays to keep stock and spending in step.
          </p>
          <p>If the purchase was a mistake, correct the stock with “Adjust count” on the Inventory page. You can still edit the amount here.</p>
        </div>
      </Modal>

      {viewing?.billFileId && (
        <FileModal fileId={viewing.billFileId} title={viewing.title} alt={`Bill photo: ${viewing.title}`} onClose={() => setViewing(null)}>
          <dl className="kv">
            <dt>Amount</dt>
            <dd>{money(viewing.amount)}</dd>
            <dt>Date</dt>
            <dd>{formatDate(viewing.expenseDate)}</dd>
            <dt>Category</dt>
            <dd>{CATEGORY_LABEL[viewing.category]}</dd>
          </dl>
        </FileModal>
      )}
    </div>
  );
}
