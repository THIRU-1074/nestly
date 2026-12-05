import { useState } from 'react';
import { rentApi } from '../../../api/rent';
import type { DueStatus } from '../../../api/types';
import { StatTile, StatusChip } from '../../../components/Bits';
import { DueLabel } from '../../../components/DueLabel';
import { SelectField, TextField } from '../../../components/Field';
import { IconRent } from '../../../components/Icons';
import { AsyncView, EmptyState } from '../../../components/States';
import { useAsync } from '../../../hooks/useAsync';
import { formatDate, formatPeriod, money } from '../../../lib/format';

/** Dues for a month, filterable by status, with totals. `version` bumps force a reload. */
export function DuesPanel({ period, onPeriod, version }: { period: string; onPeriod: (p: string) => void; version: number }) {
  const [status, setStatus] = useState<DueStatus | ''>('');
  const dues = useAsync(() => rentApi.dues({ period, status }), [period, status, version]);

  const list = dues.data ?? [];
  const billed = list.reduce((n, d) => n + d.amount, 0);
  const received = list.reduce((n, d) => n + d.paid, 0);

  return (
    <div className="stack">
      <div className="form-row form-row--3 manage-filters">
        <TextField label="Month" type="month" value={period} onChange={(e) => e.target.value && onPeriod(e.target.value)} />
        <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value as DueStatus | '')}>
          <option value="">All</option>
          <option value="DUE">Due</option>
          <option value="PARTIAL">Partly paid</option>
          <option value="PAID">Paid</option>
        </SelectField>
      </div>

      {dues.data && list.length > 0 && (
        <div className="tiles">
          <StatTile label="Billed" value={money(billed)} hint={`${list.length} dues`} />
          <StatTile label="Received" value={money(received)} tone="good" />
          <StatTile label="Outstanding" value={money(billed - received)} tone={billed - received > 0 ? 'warn' : undefined} />
        </div>
      )}

      <AsyncView
        state={dues}
        empty={
          <EmptyState title={`No dues for ${formatPeriod(period)}`} icon={<IconRent size={28} />}>
            {status ? 'Try another status.' : 'Generate this month’s rent to create one due per allotted resident.'}
          </EmptyState>
        }
      >
        {(rows) => (
          <div className="table-wrap">
            <table className="table rtable">
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">For</th>
                  <th scope="col" className="num">
                    Amount
                  </th>
                  <th scope="col" className="num">
                    Paid
                  </th>
                  <th scope="col" className="num">
                    Balance
                  </th>
                  <th scope="col">Due date</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id}>
                    <td className="rtable__main">
                      <span className="strong">{d.member.displayName}</span>{' '}
                      <span className="mono tiny muted">{d.member.memberCode}</span>
                      {d.member.room && <span className="tiny muted"> · {d.member.room}</span>}
                    </td>
                    <td data-label="For">
                      <DueLabel due={d} />
                    </td>
                    <td data-label="Amount" className="num">
                      {money(d.amount)}
                    </td>
                    <td data-label="Paid" className="num">
                      {money(d.paid)}
                    </td>
                    <td data-label="Balance" className="num strong">
                      {money(Math.max(0, d.amount - d.paid))}
                    </td>
                    <td data-label="Due date" className="nowrap">
                      {formatDate(d.dueDate, { day: 'numeric', month: 'short' })}
                    </td>
                    <td data-label="Status">
                      <StatusChip status={d.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncView>
    </div>
  );
}
