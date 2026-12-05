// Owner / manager controls on a complaint: assign to an owner or manager and move its status.
import { useState } from 'react';
import { complaintsApi } from '../../api/complaints';
import { membersApi } from '../../api/members';
import type { Complaint, ComplaintDetail, ComplaintStatus } from '../../api/types';
import { BusyLabel, Card } from '../../components/Bits';
import { SelectField, TextField } from '../../components/Field';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { enumLabel } from '../../lib/format';
import { isAdmin, ROLE_LABEL } from '../../lib/roles';

/** Allowed admin transitions: OPEN → IN_PROGRESS → RESOLVED, and anything → CLOSED. */
function nextStatuses(s: ComplaintStatus): ComplaintStatus[] {
  switch (s) {
    case 'OPEN':
      return ['IN_PROGRESS', 'CLOSED'];
    case 'IN_PROGRESS':
      return ['RESOLVED', 'CLOSED'];
    case 'RESOLVED':
      return ['CLOSED'];
    case 'CLOSED':
      return [];
  }
}

export function AdminControls({
  complaint,
  onDetail,
  onAssigned,
}: {
  complaint: ComplaintDetail;
  onDetail: (d: ComplaintDetail) => void;
  onAssigned: (c: Complaint) => void;
}) {
  const staff = useAsync(
    // The server accepts only owners and managers as assignees (not residents or kitchen staff).
    async () => (await membersApi.listAdmin()).filter((m) => isAdmin(m.role) && m.status === 'ACTIVE'),
    [],
  );
  const { busy, run } = useAction();
  // Its own action so the status button's spinner and check reflect only status changes.
  const statusAction = useAction();
  const options = nextStatuses(complaint.status);
  const [status, setStatus] = useState<ComplaintStatus | ''>('');
  const [note, setNote] = useState('');

  const changeStatus = async () => {
    if (!status) return;
    const out = await statusAction.run(() => complaintsApi.setStatus(complaint.id, status, note.trim() || undefined), `Moved to ${enumLabel(status)}`);
    if (out) {
      onDetail(out);
      setStatus('');
      setNote('');
    }
  };

  const assign = async (memberId: number) => {
    const out = await run(() => complaintsApi.assign(complaint.id, memberId), 'Assigned');
    if (out) onAssigned(out);
  };

  return (
    <Card title="Manage" className="card--accent">
      <div className="stack">
        <SelectField
          label="Assigned to"
          value={complaint.assignee?.id ?? ''}
          disabled={busy || !staff.data}
          onChange={(e) => e.target.value && void assign(Number(e.target.value))}
          hint={staff.error ? 'Could not load staff.' : undefined}
        >
          <option value="">{complaint.assignee ? complaint.assignee.displayName : 'Not assigned'}</option>
          {(staff.data ?? [])
            .filter((m) => m.id !== complaint.assignee?.id)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName} ({ROLE_LABEL[m.role]})
              </option>
            ))}
        </SelectField>

        {options.length > 0 ? (
          <div className="stack-sm">
            <SelectField label="Change status" value={status} onChange={(e) => setStatus(e.target.value as ComplaintStatus | '')}>
              <option value="">Choose…</option>
              {options.map((s) => (
                <option key={s} value={s}>
                  {enumLabel(s)}
                </option>
              ))}
            </SelectField>
            {status && (
              <TextField
                label="Note for the resident (optional)"
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={status === 'RESOLVED' ? 'Plumber replaced the tap washer' : ''}
              />
            )}
            <button type="button" className="btn btn--primary" disabled={!status || busy || statusAction.busy} onClick={() => void changeStatus()}>
              <BusyLabel busy={statusAction.busy} done={statusAction.done}>
                Update status
              </BusyLabel>
            </button>
          </div>
        ) : (
          <p className="small muted">This complaint is closed.</p>
        )}
      </div>
    </Card>
  );
}
