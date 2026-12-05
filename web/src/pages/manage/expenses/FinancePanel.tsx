// Finance summary (cash basis): income from approved resident payments vs paid expenses, per
// month. The chart is plain CSS: one column per month with an income bar and an expense bar; tap,
// hover or focus a month to see its breakdown. A table carries the same numbers for screen readers.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { financeApi } from '../../../api/finance';
import { EXPENSE_CATEGORIES, type ExpenseCategory, type FinanceIncome, type FinanceMonth, type FinanceSummary } from '../../../api/types';
import { CountUp, StatTile } from '../../../components/Bits';
import { TextField } from '../../../components/Field';
import { IconChart } from '../../../components/Icons';
import { AsyncView, EmptyState } from '../../../components/States';
import { useAsync } from '../../../hooks/useAsync';
import { addMonths } from '../../../lib/dates';
import { formatPeriod, formatPeriodShort, money } from '../../../lib/format';
import { currentPeriod } from '../shared';
import { CATEGORY_LABEL, categoryIcon } from './expenseBits';

const INCOME_PARTS: { key: keyof Omit<FinanceIncome, 'total'>; label: string }[] = [
  { key: 'rent', label: 'Rent' },
  { key: 'eb', label: 'Electricity (EB)' },
  { key: 'internet', label: 'Internet' },
  { key: 'extra', label: 'Extra charges' },
];

function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm) + 1;
}

function signedMoney(n: number): string {
  return n < 0 ? `−${money(-n)}` : money(n);
}

function nonZeroCategories(expenses: Record<ExpenseCategory, number>): ExpenseCategory[] {
  return EXPENSE_CATEGORIES.filter((c) => (expenses[c] ?? 0) > 0).sort((a, b) => expenses[b] - expenses[a]);
}

function MonthDetail({ m }: { m: FinanceMonth }) {
  const cats = nonZeroCategories(m.expenses);
  return (
    <div className="fin-detail" aria-live="polite">
      <div className="row row--between">
        <h3 className="strong">{formatPeriod(m.period)}</h3>
        <span className={`strong num ${m.net < 0 ? 'text-bad' : 'text-good'}`}>Net {signedMoney(m.net)}</span>
      </div>
      <div className="grid-2 fin-detail__cols">
        <div>
          <p className="fin-detail__head">
            <span className="fin-swatch fin-swatch--income" aria-hidden="true" /> Income {money(m.income.total)}
          </p>
          <dl className="kv">
            {INCOME_PARTS.map((p) => (
              <div key={p.key} className="kv__row">
                <dt>{p.label}</dt>
                <dd className="num">{money(m.income[p.key])}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <p className="fin-detail__head">
            <span className="fin-swatch fin-swatch--expense" aria-hidden="true" /> Expenses {money(m.expenseTotal)}
          </p>
          {cats.length === 0 ? (
            <p className="small muted">No paid expenses this month.</p>
          ) : (
            <dl className="kv">
              {cats.map((c) => (
                <div key={c} className="kv__row">
                  <dt className="row row--nowrap">
                    {categoryIcon(c, 14)} {CATEGORY_LABEL[c]}
                  </dt>
                  <dd className="num">{money(m.expenses[c])}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
    </div>
  );
}

function Chart({ data }: { data: FinanceSummary }) {
  const [selected, setSelected] = useState(data.months.length - 1);
  const max = Math.max(1, ...data.months.map((m) => Math.max(m.income.total, m.expenseTotal)));
  const current = data.months[Math.min(selected, data.months.length - 1)];
  return (
    <figure className="fin-chart">
      <figcaption className="fin-chart__head">
        <span className="strong">Income vs expenses</span>
        <span className="fin-legend">
          <span>
            <span className="fin-swatch fin-swatch--income" aria-hidden="true" /> Income
          </span>
          <span>
            <span className="fin-swatch fin-swatch--expense" aria-hidden="true" /> Expenses
          </span>
        </span>
      </figcaption>
      <div className="fin-plot">
        <div className="fin-plot__axis" aria-hidden="true">
          <span>{money(max)}</span>
          <span>{money(Math.round(max / 2))}</span>
          <span>₹0</span>
        </div>
        <div className="fin-plot__cols" role="listbox" aria-label="Months: pick one to see its breakdown" style={{ gridTemplateColumns: `repeat(${data.months.length}, minmax(0, 1fr))` }}>
          {data.months.map((m, i) => (
            <button
              key={m.period}
              type="button"
              role="option"
              aria-selected={i === selected}
              className={`fin-col ${i === selected ? 'is-on' : ''}`}
              onClick={() => setSelected(i)}
              onMouseEnter={() => setSelected(i)}
              onFocus={() => setSelected(i)}
              aria-label={`${formatPeriod(m.period)}: income ${money(m.income.total)}, expenses ${money(m.expenseTotal)}, net ${signedMoney(m.net)}`}
            >
              <span className="fin-col__bars" aria-hidden="true">
                <span className="fin-bar fin-bar--income" style={{ height: `${(m.income.total / max) * 100}%` }} />
                <span className="fin-bar fin-bar--expense" style={{ height: `${(m.expenseTotal / max) * 100}%` }} />
              </span>
              <span className="fin-col__label" aria-hidden="true">
                {formatPeriodShort(m.period).split(' ')[0]}
              </span>
            </button>
          ))}
        </div>
      </div>
      {current && <MonthDetail m={current} />}
    </figure>
  );
}

function Tables({ data }: { data: FinanceSummary }) {
  const cats = nonZeroCategories(data.totals.expenses);
  const maxCat = Math.max(1, ...cats.map((c) => data.totals.expenses[c]));
  return (
    <div className="stack-lg">
      <div className="table-wrap">
        <table className="table rtable">
          <caption className="visually-hidden">Income and expenses by month</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col" className="num">
                Rent
              </th>
              <th scope="col" className="num">
                EB
              </th>
              <th scope="col" className="num">
                Internet
              </th>
              <th scope="col" className="num">
                Extra
              </th>
              <th scope="col" className="num">
                Income
              </th>
              <th scope="col" className="num">
                Expenses
              </th>
              <th scope="col" className="num">
                Net
              </th>
            </tr>
          </thead>
          <tbody>
            {data.months.map((m) => (
              <tr key={m.period}>
                <th scope="row" className="rtable__main fin-table__month">
                  {formatPeriod(m.period)}
                </th>
                <td data-label="Rent" className="num">
                  {money(m.income.rent)}
                </td>
                <td data-label="EB" className="num">
                  {money(m.income.eb)}
                </td>
                <td data-label="Internet" className="num">
                  {money(m.income.internet)}
                </td>
                <td data-label="Extra" className="num">
                  {money(m.income.extra)}
                </td>
                <td data-label="Income" className="num strong">
                  {money(m.income.total)}
                </td>
                <td data-label="Expenses" className="num strong">
                  {money(m.expenseTotal)}
                </td>
                <td data-label="Net" className={`num strong ${m.net < 0 ? 'text-bad' : 'text-good'}`}>
                  {signedMoney(m.net)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="fin-table__total">
              <th scope="row" className="rtable__main">
                Total
              </th>
              <td data-label="Rent" className="num">
                {money(data.totals.income.rent)}
              </td>
              <td data-label="EB" className="num">
                {money(data.totals.income.eb)}
              </td>
              <td data-label="Internet" className="num">
                {money(data.totals.income.internet)}
              </td>
              <td data-label="Extra" className="num">
                {money(data.totals.income.extra)}
              </td>
              <td data-label="Income" className="num strong">
                {money(data.totals.income.total)}
              </td>
              <td data-label="Expenses" className="num strong">
                {money(data.totals.expenseTotal)}
              </td>
              <td data-label="Net" className={`num strong ${data.totals.net < 0 ? 'text-bad' : 'text-good'}`}>
                {signedMoney(data.totals.net)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <section className="stack-sm" aria-label="Expenses by category">
        <h3 className="section-title">Expenses by category</h3>
        {cats.length === 0 ? (
          <p className="small muted">No paid expenses in this range.</p>
        ) : (
          <ul className="savings-bars fin-cats">
            {cats.map((c) => (
              <li key={c} className="savings-bars__row">
                <span className="savings-bars__label row row--nowrap">
                  {categoryIcon(c, 14)} {CATEGORY_LABEL[c]}
                </span>
                <span className="bar grow" aria-hidden="true">
                  <span className="bar__fill fin-cats__fill" style={{ width: `${(data.totals.expenses[c] / maxCat) * 100}%` }} />
                </span>
                <span className="num strong savings-bars__value">{money(data.totals.expenses[c])}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export function FinancePanel() {
  const [to, setTo] = useState(currentPeriod());
  const [from, setFrom] = useState(addMonths(currentPeriod(), -5));
  const span = monthsBetween(from, to);
  const valid = span >= 1 && span <= 24;
  const summary = useAsync((signal) => (valid ? financeApi.summary(from, to, signal) : Promise.reject(new Error('Pick a range of 1 to 24 months, with From before To.'))), [from, to]);

  return (
    <div className="stack">
      <div className="form-row form-row--3 manage-filters">
        <TextField label="From" type="month" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />
        <TextField label="To" type="month" value={to} min={from} max={currentPeriod()} onChange={(e) => e.target.value && setTo(e.target.value)} />
      </div>
      <AsyncView
        state={summary}
        rows={4}
        isEmpty={(d) => d.months.every((m) => m.income.total === 0 && m.expenseTotal === 0) && d.totals.outstandingDues === 0 && d.totals.unpaidExpenses === 0}
        empty={
          <EmptyState title="Nothing to show yet" icon={<IconChart size={28} />}>
            Approved rent payments and paid expenses in this range appear here.
          </EmptyState>
        }
      >
        {(d) => (
          <div className="stack-lg">
            <div className="tiles">
              <StatTile label="Income" value={<CountUp value={d.totals.income.total} format={money} fromZero />} hint={`${d.months.length} months, payments received`} />
              <StatTile label="Expenses" value={<CountUp value={d.totals.expenseTotal} format={money} fromZero />} hint="paid" />
              <StatTile label="Net" value={<CountUp value={d.totals.net} format={signedMoney} fromZero />} tone={d.totals.net < 0 ? 'bad' : 'good'} />
              <StatTile label="Dues outstanding" value={money(d.totals.outstandingDues)} hint="residents owe now" tone={d.totals.outstandingDues ? 'warn' : undefined} to="/manage/rent" />
              <StatTile label="Unpaid expenses" value={money(d.totals.unpaidExpenses)} hint="you owe now" tone={d.totals.unpaidExpenses ? 'warn' : undefined} />
            </div>
            <Chart key={`${d.from}-${d.to}`} data={d} />
            <Tables data={d} />
            <p className="small muted">
              Cash basis: income is counted in the month a resident’s payment was made and approved; expenses in the month they were paid.{' '}
              <Link to="/manage/rent">Open the rent desk</Link> to chase dues.
            </p>
          </div>
        )}
      </AsyncView>
    </div>
  );
}
