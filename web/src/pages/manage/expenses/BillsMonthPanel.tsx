// The month's recurring bills: what is recorded, due or overdue, with the account reference you
// need at the counter or on the payment app.
import { useState } from 'react';
import { billsApi, expensesApi } from '../../../api/finance';
import type { BillMonthRow, Expense } from '../../../api/types';
import { Chip, CountUp, StatTile } from '../../../components/Bits';
import { TextField } from '../../../components/Field';
import { FileModal } from '../../../components/FileView';
import { IconCheck, IconImage, IconReceipt, IconTag } from '../../../components/Icons';
import { AsyncView, EmptyState } from '../../../components/States';
import { useAction } from '../../../hooks/useAction';
import { useAsync } from '../../../hooks/useAsync';
import { today } from '../../../lib/dates';
import { formatDate, formatPeriod, money, num } from '../../../lib/format';
import { currentPeriod } from '../shared';
import { BILL_STATUS, categoryIcon, METHOD_LABEL, ordinal } from './expenseBits';
import { RecordBillModal } from './RecordBillModal';

export function BillsMonthPanel({ onManage }: { onManage: () => void }) {
  const [period, setPeriod] = useState(currentPeriod());
  const rows = useAsync((signal) => billsApi.month(period, signal), [period]);
  const [recording, setRecording] = useState<BillMonthRow | null>(null);
  const [viewing, setViewing] = useState<Expense | null>(null);
  const { busy, run } = useAction();

  const list = rows.data ?? [];
  const recordedTotal = list.reduce((n, r) => n + (r.expense?.amount ?? 0), 0);
  const open = list.filter((r) => r.status !== 'RECORDED');
  const openEstimate = open.reduce((n, r) => n + r.bill.amountEstimate, 0);
  const overdue = list.filter((r) => r.status === 'OVERDUE').length;

  const replace = (billId: number, expense: Expense) =>
    rows.setData((prev) => prev?.map((r) => (r.bill.id === billId ? { ...r, expense, status: 'RECORDED' } : r)));

  const markPaid = async (r: BillMonthRow) => {
    if (!r.expense) return;
    const out = await run(() => expensesApi.update(r.expense!.id, { status: 'PAID', paidOn: today() }), `${r.bill.name} marked paid`);
    if (out) replace(r.bill.id, out);
  };

  return (
    <div className="stack">
      <div className="form-row form-row--3 manage-filters">
        <TextField label="Month" type="month" value={period} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
      </div>

      {rows.data && list.length > 0 && (
        <div className="tiles">
          <StatTile label="Recorded this month" value={<CountUp value={recordedTotal} format={money} />} hint={`${list.length - open.length} of ${list.length} bills`} />
          <StatTile label="Still to pay" value={num(open.length)} hint={openEstimate > 0 ? `about ${money(openEstimate)}` : undefined} tone={open.length ? 'warn' : 'good'} />
          <StatTile label="Overdue" value={num(overdue)} tone={overdue ? 'bad' : undefined} />
        </div>
      )}

      <AsyncView
        state={rows}
        empty={
          <EmptyState title="No recurring bills yet" icon={<IconReceipt size={28} />}>
            <p>Add your EB connection, broadband, water and staff salary once, and Nestly reminds you every month.</p>
            <button type="button" className="btn btn--primary" onClick={onManage}>
              Add a recurring bill
            </button>
          </EmptyState>
        }
      >
        {(items) => (
          <ul className="bill-list">
            {items.map((r) => {
              const st = BILL_STATUS[r.status];
              const e = r.expense;
              return (
                <li key={r.bill.id} className={`bill-row bill-row--${r.status.toLowerCase()}`}>
                  <span className="bill-row__icon" aria-hidden="true">
                    {categoryIcon(r.bill.category, 20)}
                  </span>
                  <div className="grow stack-sm bill-row__main">
                    <div className="row">
                      <p className="strong">{r.bill.name}</p>
                      <Chip tone={st.tone}>{st.label}</Chip>
                      {e?.status === 'UNPAID' && <Chip tone="warn">Unpaid</Chip>}
                      {!r.bill.active && <Chip>Inactive</Chip>}
                    </div>
                    <p className="small muted">
                      {r.bill.vendor && `${r.bill.vendor} · `}
                      Due on the {ordinal(r.bill.dueDay)} ({formatDate(r.dueDate, { day: 'numeric', month: 'short' })})
                    </p>
                    {r.bill.accountRef && (
                      <p className="small row row--nowrap">
                        <IconTag size={14} />
                        <span className="visually-hidden">Account reference: </span>
                        <span className="mono">{r.bill.accountRef}</span>
                      </p>
                    )}
                    {e && (
                      <p className="small muted">
                        {e.status === 'PAID' && e.paidOn
                          ? `Paid ${formatDate(e.paidOn, { day: 'numeric', month: 'short' })}${e.method ? ` by ${METHOD_LABEL[e.method]}` : ''}`
                          : 'Recorded, not paid yet'}
                        {e.note && ` · ${e.note}`}
                      </p>
                    )}
                  </div>
                  <div className="bill-row__side">
                    <span className="strong num">{e ? money(e.amount) : r.bill.amountEstimate > 0 ? `~${money(r.bill.amountEstimate)}` : '—'}</span>
                    <div className="row row--end">
                      {e?.billFileId && (
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setViewing(e)} aria-label={`View bill photo for ${r.bill.name}`}>
                          <IconImage size={16} /> Bill
                        </button>
                      )}
                      {!e && (
                        <button type="button" className="btn btn--soft btn--sm" onClick={() => setRecording(r)}>
                          Record payment
                        </button>
                      )}
                      {e?.status === 'UNPAID' && (
                        <button type="button" className="btn btn--good btn--sm" onClick={() => void markPaid(r)} disabled={busy}>
                          <IconCheck size={16} /> Mark paid
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </AsyncView>

      {recording && (
        <RecordBillModal
          row={recording}
          onClose={() => setRecording(null)}
          onRecorded={(e) => {
            replace(recording.bill.id, e);
            setRecording(null);
          }}
        />
      )}
      {viewing?.billFileId && (
        <FileModal fileId={viewing.billFileId} title={viewing.title} alt={`Bill photo: ${viewing.title}`} onClose={() => setViewing(null)}>
          <dl className="kv">
            <dt>Amount</dt>
            <dd>{money(viewing.amount)}</dd>
            <dt>For</dt>
            <dd>{viewing.period ? formatPeriod(viewing.period) : formatDate(viewing.expenseDate)}</dd>
          </dl>
        </FileModal>
      )}
    </div>
  );
}
