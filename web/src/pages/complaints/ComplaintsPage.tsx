import { useState } from 'react';
import { Link } from 'react-router-dom';
import { complaintsApi } from '../../api/complaints';
import type { ComplaintCategory, ComplaintStatus } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { Card, PageHeader, Tabs } from '../../components/Bits';
import { SelectField } from '../../components/Field';
import { IconPlus, IconWrench } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { enumLabel } from '../../lib/format';
import { isAdmin } from '../../lib/roles';
import { CATEGORIES, ComplaintRow, STATUSES } from './complaintBits';

type StatusFilter = ComplaintStatus | '';

export default function ComplaintsPage() {
  useTitle('Complaints');
  const me = useMe();
  const admin = isAdmin(me.role);
  const [status, setStatus] = useState<StatusFilter>('');
  const [category, setCategory] = useState<ComplaintCategory | ''>('');
  const list = useAsync(() => complaintsApi.list({ status, category }), [status, category]);

  return (
    <div className="stack-lg">
      <PageHeader
        title="Complaints"
        subtitle={admin ? 'Every complaint in your PG.' : 'Something broken? Tell us and follow it until it is fixed.'}
        actions={
          <Link to="/complaints/new" className="btn btn--primary">
            <IconPlus size={18} /> Raise complaint
          </Link>
        }
      />

      <div className="stack">
        <Tabs<StatusFilter>
          label="Filter by status"
          value={status}
          onChange={setStatus}
          options={[{ value: '', label: 'All' }, ...STATUSES.map((s) => ({ value: s, label: enumLabel(s) }))]}
        />
        <SelectField label="Category" value={category} onChange={(e) => setCategory(e.target.value as ComplaintCategory | '')} className="complaints-filter">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </SelectField>
      </div>

      <Card>
        <AsyncView
          state={list}
          empty={
            <EmptyState title={status || category ? 'Nothing matches these filters' : 'No complaints'} icon={<IconWrench size={28} />}>
              {status || category ? 'Try another status or category.' : 'All good so far. If something breaks, raise a complaint with a photo.'}
            </EmptyState>
          }
        >
          {(items) => (
            <ul className="list">
              {items.map((c) => (
                <ComplaintRow key={c.id} c={c} showRaiser={admin} />
              ))}
            </ul>
          )}
        </AsyncView>
      </Card>
    </div>
  );
}
