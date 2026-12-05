// Platform admin: every PG on Nestly with counts only (no resident PII), suspend / activate.
import { useState } from 'react';
import { platformApi } from '../../api/platform';
import type { PgSummary } from '../../api/types';
import { PageHeader, StatTile, StatusChip } from '../../components/Bits';
import { IconBuilding } from '../../components/Icons';
import { ConfirmDialog } from '../../components/Modal';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { formatDateTime, num } from '../../lib/format';

export default function PlatformPgsPage() {
  useTitle('PGs');
  const pgs = useAsync(() => platformApi.pgs(), []);
  const { busy, run } = useAction();
  const [target, setTarget] = useState<PgSummary | null>(null);

  const toggle = async () => {
    if (!target) return;
    const next = target.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const out = await run(() => platformApi.setPgStatus(target.id, next), next === 'SUSPENDED' ? `${target.name} suspended` : `${target.name} is active again`);
    if (out) pgs.setData((list) => list?.map((p) => (p.id === out.id ? out : p)));
    setTarget(null);
  };

  const list = pgs.data ?? [];
  const active = list.filter((p) => p.status === 'ACTIVE').length;
  const residents = list.reduce((n, p) => n + p.residents, 0);

  return (
    <div className="stack-lg">
      <PageHeader title="PGs on Nestly" subtitle="Suspending a PG signs out everyone in it until you activate it again." />
      {pgs.data && (
        <div className="tiles">
          <StatTile label="PGs" value={num(list.length)} />
          <StatTile label="Active" value={num(active)} tone="good" />
          <StatTile label="Suspended" value={num(list.length - active)} tone={list.length - active ? 'bad' : undefined} />
          <StatTile label="Active residents" value={num(residents)} />
        </div>
      )}
      <AsyncView
        state={pgs}
        rows={4}
        empty={
          <EmptyState title="No PGs yet" icon={<IconBuilding size={28} />}>
            PGs appear here when owners sign up.
          </EmptyState>
        }
      >
        {(items) => (
          <div className="table-wrap">
            <table className="table rtable">
              <thead>
                <tr>
                  <th scope="col">PG</th>
                  <th scope="col">City</th>
                  <th scope="col">Owner</th>
                  <th scope="col" className="num">
                    Residents
                  </th>
                  <th scope="col">Created</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id} className={p.status === 'SUSPENDED' ? 'is-dim' : undefined}>
                    <td className="rtable__main">
                      <div className="row row--nowrap">
                        <span className="swatch" style={{ background: p.accent }} aria-hidden="true" />
                        <div>
                          <p className="strong">{p.name}</p>
                          <p className="tiny muted mono">{p.code}</p>
                        </div>
                      </div>
                    </td>
                    <td data-label="City">{p.city || <span className="muted">—</span>}</td>
                    <td data-label="Owner">{p.ownerName || <span className="muted">—</span>}</td>
                    <td data-label="Residents" className="num">
                      {num(p.residents)}
                    </td>
                    <td data-label="Created" className="nowrap">
                      {formatDateTime(p.createdAt)}
                    </td>
                    <td data-label="Status">
                      <StatusChip status={p.status} />
                    </td>
                    <td className="rtable__action">
                      <button
                        type="button"
                        className={`btn btn--sm ${p.status === 'ACTIVE' ? 'btn--danger-ghost' : 'btn--ghost'}`}
                        onClick={() => setTarget(p)}
                      >
                        {p.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AsyncView>

      <ConfirmDialog
        open={target !== null}
        title={target?.status === 'ACTIVE' ? `Suspend ${target.name}?` : `Activate ${target?.name ?? ''}?`}
        message={
          target?.status === 'ACTIVE' ? (
            <p>Every member of {target.name} is signed out and cannot sign in until you activate the PG again. No data is deleted.</p>
          ) : (
            <p>Members of {target?.name} can sign in again.</p>
          )
        }
        confirmLabel={target?.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
        danger={target?.status === 'ACTIVE'}
        busy={busy}
        onConfirm={() => void toggle()}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}
