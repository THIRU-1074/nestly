// Leaves: date ranges when the resident is away, so every meal in them is OUT.
import { useState, type FormEvent } from 'react';
import { mealsApi } from '../../api/meals';
import type { Leave } from '../../api/types';
import { BusyLabel, Card } from '../../components/Bits';
import { TextField } from '../../components/Field';
import { IconCalendar, IconTrash } from '../../components/Icons';
import { ConfirmDialog } from '../../components/Modal';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { addDays, today } from '../../lib/dates';
import { formatDate } from '../../lib/format';

export function LeavesPanel({ onChanged }: { onChanged: () => void }) {
  const leaves = useAsync(() => mealsApi.leaves(), []);
  const { busy, done, run } = useAction();
  const todayIso = today();
  const [from, setFrom] = useState(addDays(todayIso, 1));
  const [to, setTo] = useState(addDays(todayIso, 2));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState<Leave | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!from || !to || to < from) {
      setError('The end date must be on or after the start date');
      return;
    }
    setError(undefined);
    const created = await run(() => mealsApi.addLeave(from, to, reason.trim()), 'Leave added. Your meals in those days are OUT.');
    if (created) {
      leaves.setData((list) => [created, ...(list ?? [])]);
      setReason('');
      onChanged();
    }
  };

  const remove = async () => {
    if (!removing) return;
    const target = removing;
    const ok = await run(() => mealsApi.deleteLeave(target.id), 'Leave removed');
    setRemoving(null);
    if (ok !== undefined) {
      leaves.setData((list) => (list ?? []).filter((l) => l.id !== target.id));
      onChanged();
    }
  };

  return (
    <div className="stack">
      <Card title="Going home or travelling?">
        <form className="form" onSubmit={submit}>
          <p className="ink-2 small">Add a leave and all your meals in those days turn OUT. Meals already locked stay as they were.</p>
          <div className="form-row">
            <TextField label="From" type="date" min={todayIso} value={from} onChange={(e) => setFrom(e.target.value)} required />
            <TextField label="To" type="date" min={from || todayIso} value={to} onChange={(e) => setTo(e.target.value)} required error={error} />
          </div>
          <TextField label="Reason (optional)" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Going home for Pongal" />
          <div className="row row--end">
            <button type="submit" className="btn btn--primary" disabled={busy}>
              <BusyLabel busy={busy} done={done}>
                Add leave
              </BusyLabel>
            </button>
          </div>
        </form>
      </Card>

      <Card title="Your leaves">
        <AsyncView
          state={leaves}
          empty={
            <EmptyState title="No leaves" icon={<IconCalendar size={28} />}>
              Upcoming leaves and those from the last 30 days show here.
            </EmptyState>
          }
        >
          {(list) => (
            <ul className="list">
              {list.map((l) => (
                <li key={l.id} className="list__item">
                  <span className="avatar" style={{ width: 40, height: 40 }} aria-hidden="true">
                    <IconCalendar size={18} />
                  </span>
                  <div className="grow">
                    <p className="list__title">
                      {formatDate(l.from, { day: 'numeric', month: 'short' })} – {formatDate(l.to, { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                    {l.reason && <p className="small muted">{l.reason}</p>}
                  </div>
                  {l.to >= todayIso && (
                    <button type="button" className="icon-btn" aria-label={`Delete leave from ${l.from} to ${l.to}`} onClick={() => setRemoving(l)}>
                      <IconTrash />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </AsyncView>
      </Card>

      <ConfirmDialog
        open={removing !== null}
        title="Delete this leave?"
        message="Meals in these days go back to your weekly pattern (unless they are already locked)."
        confirmLabel="Delete leave"
        danger
        busy={busy}
        onConfirm={() => void remove()}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
