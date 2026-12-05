// Audit log: who approved, allotted, invited or changed what, newest first.
import { useMemo, useState } from 'react';
import { auditApi } from '../../api/dashboard';
import { PageHeader } from '../../components/Bits';
import { IconList, IconSearch } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { enumLabel, formatDateTime } from '../../lib/format';

export default function AuditPage() {
  useTitle('Audit log');
  const audit = useAsync(() => auditApi.list(100), []);
  const [query, setQuery] = useState('');

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = audit.data ?? [];
    if (!q) return list;
    return list.filter((a) => [a.action, a.detail, a.actor?.displayName ?? '', a.actor?.memberCode ?? ''].join(' ').toLowerCase().includes(q));
  }, [audit.data, query]);

  return (
    <div className="stack-lg">
      <PageHeader title="Audit log" subtitle="The last 100 sensitive actions: approvals, allotments, invites and status changes." />
      <label className="search">
        <span className="visually-hidden">Filter the audit log</span>
        <IconSearch size={18} />
        <input className="input" type="search" placeholder="Filter by action, person or detail" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <AsyncView
        state={audit}
        rows={6}
        isEmpty={() => shown.length === 0}
        empty={
          <EmptyState title={query ? 'Nothing matches' : 'No activity yet'} icon={<IconList size={28} />}>
            {query ? 'Try another word.' : 'Approvals, allotments and member changes are recorded here.'}
          </EmptyState>
        }
      >
        {() => (
          <ol className="audit">
            {shown.map((a) => (
              <li key={a.id} className="audit__item">
                <span className="audit__dot" aria-hidden="true" />
                <div className="grow">
                  <p>
                    <span className="strong">{enumLabel(a.action)}</span>
                    {a.detail && <span className="ink-2"> · {a.detail}</span>}
                  </p>
                  <p className="tiny muted">
                    <time dateTime={a.createdAt}>{formatDateTime(a.createdAt)}</time> ·{' '}
                    {a.actor ? (
                      <>
                        {a.actor.displayName} <span className="mono">{a.actor.memberCode}</span>
                      </>
                    ) : (
                      'System or platform admin'
                    )}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </AsyncView>
    </div>
  );
}
