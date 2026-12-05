// Complaints board: every complaint in the PG with filters, inline assign and status changes.
import { useMemo, useState } from 'react';
import { complaintsApi } from '../../api/complaints';
import { membersApi } from '../../api/members';
import type { Complaint, ComplaintCategory, ComplaintStatus } from '../../api/types';
import { PageHeader, StatTile, Tabs } from '../../components/Bits';
import { SelectField } from '../../components/Field';
import { IconWrench } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { enumLabel, num } from '../../lib/format';
import { BoardRow } from './complaints/BoardRow';

const CATEGORIES: ComplaintCategory[] = ['PLUMBING', 'ELECTRICAL', 'FOOD', 'CLEANING', 'WIFI', 'FURNITURE', 'SECURITY', 'OTHER'];
type StatusFilter = ComplaintStatus | 'ACTIVE' | '';
const PRIORITY_RANK: Record<Complaint['priority'], number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

export default function ComplaintsBoardPage() {
  useTitle('Complaints board');
  const [status, setStatus] = useState<StatusFilter>('ACTIVE');
  const [category, setCategory] = useState<ComplaintCategory | ''>('');
  // "Active" (open + in progress) is filtered here; the server filters single statuses.
  const serverStatus = status === 'ACTIVE' ? '' : status;
  const complaints = useAsync(() => complaintsApi.list({ status: serverStatus, category }), [serverStatus, category]);
  const staff = useAsync(
    async () => (await membersApi.listAdmin()).filter((m) => m.role !== 'RESIDENT' && m.status === 'ACTIVE'),
    [],
  );

  const shown = useMemo(() => {
    const list = (complaints.data ?? []).filter((c) => status !== 'ACTIVE' || c.status === 'OPEN' || c.status === 'IN_PROGRESS');
    return [...list].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAt.localeCompare(b.createdAt));
  }, [complaints.data, status]);

  const all = complaints.data ?? [];
  const count = (s: ComplaintStatus) => all.filter((c) => c.status === s).length;

  const replace = (c: Complaint) => complaints.setData((list) => list?.map((x) => (x.id === c.id ? { ...x, ...c } : x)));

  return (
    <div className="stack-lg">
      <PageHeader title="Complaints board" subtitle="Oldest high-priority issues first. Assign someone, then move it along." />

      {complaints.data && serverStatus === '' && (
        <div className="tiles">
          <StatTile label="Open" value={num(count('OPEN'))} tone={count('OPEN') ? 'warn' : undefined} />
          <StatTile label="In progress" value={num(count('IN_PROGRESS'))} />
          <StatTile label="Resolved" value={num(count('RESOLVED'))} hint="Waiting for resident to confirm" tone="good" />
          <StatTile label="Unassigned" value={num(all.filter((c) => !c.assignee && c.status !== 'CLOSED').length)} />
        </div>
      )}

      <div className="manage-toolbar">
        <Tabs<StatusFilter>
          label="Filter by status"
          value={status}
          onChange={setStatus}
          options={[
            { value: 'ACTIVE', label: 'Active' },
            { value: 'OPEN', label: 'Open' },
            { value: 'IN_PROGRESS', label: 'In progress' },
            { value: 'RESOLVED', label: 'Resolved' },
            { value: 'CLOSED', label: 'Closed' },
            { value: '', label: 'All' },
          ]}
        />
        <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value as ComplaintCategory | '')} className="manage-toolbar__select">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {enumLabel(c)}
            </option>
          ))}
        </SelectField>
      </div>

      <AsyncView
        state={complaints}
        rows={4}
        isEmpty={() => shown.length === 0}
        empty={
          <EmptyState title="No complaints here" icon={<IconWrench size={28} />}>
            {status === 'ACTIVE' ? 'Nothing open right now. Nice work.' : 'Try another filter.'}
          </EmptyState>
        }
      >
        {() => (
          <ul className="board-list">
            {shown.map((c) => (
              <BoardRow key={c.id} c={c} staff={staff.data ?? []} onChanged={replace} />
            ))}
          </ul>
        )}
      </AsyncView>
    </div>
  );
}
