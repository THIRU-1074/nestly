// One complaint on the admin board with inline assign and status change.
import { useId } from 'react';
import { Link } from 'react-router-dom';
import { complaintsApi } from '../../../api/complaints';
import type { Complaint, ComplaintStatus, MemberAdmin } from '../../../api/types';
import { Chip, MemberName, StatusChip, type Tone } from '../../../components/Bits';
import { IconChat, IconImage } from '../../../components/Icons';
import { useAction } from '../../../hooks/useAction';
import { enumLabel, timeAgo } from '../../../lib/format';

/** Admin transitions: OPEN → IN_PROGRESS → RESOLVED, and any → CLOSED. */
const NEXT: Record<ComplaintStatus, ComplaintStatus[]> = {
  OPEN: ['IN_PROGRESS', 'CLOSED'],
  IN_PROGRESS: ['RESOLVED', 'CLOSED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
};

function ageTone(c: Complaint, now = Date.now()): Tone {
  if (c.status === 'RESOLVED' || c.status === 'CLOSED') return 'neutral';
  const days = (now - new Date(c.createdAt).getTime()) / 86_400_000;
  if (days > 7) return 'bad';
  if (days > 2) return 'warn';
  return 'neutral';
}

export function BoardRow({ c, staff, onChanged }: { c: Complaint; staff: MemberAdmin[]; onChanged: (c: Complaint) => void }) {
  const { busy, run } = useAction();
  const id = useId();
  const next = NEXT[c.status];

  const setStatus = async (status: ComplaintStatus) => {
    const out = await run(() => complaintsApi.setStatus(c.id, status), `Marked ${enumLabel(status).toLowerCase()}`);
    if (out) {
      const { comments: _comments, ...rest } = out;
      onChanged(rest);
    }
  };

  const assign = async (memberId: number) => {
    const out = await run(() => complaintsApi.assign(c.id, memberId), 'Assigned');
    if (out) onChanged(out);
  };

  // Keep the current assignee selectable even if they are no longer staff.
  const orphan = c.assignee && !staff.some((s) => s.id === c.assignee?.id) ? c.assignee : null;

  return (
    <li className="card board-row">
      <div className="board-row__main">
        <div className="row">
          <StatusChip status={c.status} />
          <StatusChip status={c.priority} />
          <Chip>{enumLabel(c.category)}</Chip>
          <Chip tone={ageTone(c)}>{timeAgo(c.createdAt)}</Chip>
        </div>
        <Link to={`/complaints/${c.id}`} className="board-row__title">
          {c.title}
        </Link>
        <p className="small muted">
          #{c.id} · by <MemberName member={c.raisedBy} />
          {c.commentCount > 0 && (
            <span className="board-row__meta">
              <IconChat size={14} /> {c.commentCount}
            </span>
          )}
          {c.photoFileId !== null && (
            <span className="board-row__meta">
              <IconImage size={14} /> photo
            </span>
          )}
        </p>
      </div>
      <div className="board-row__controls">
        <div className="field">
          <label className="field__label" htmlFor={`${id}-assign`}>
            Assignee
          </label>
          <select
            id={`${id}-assign`}
            className="input input--select"
            value={c.assignee?.id ?? ''}
            disabled={busy || c.status === 'CLOSED'}
            onChange={(e) => e.target.value && void assign(Number(e.target.value))}
          >
            <option value="">Unassigned</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName} ({enumLabel(s.role)})
              </option>
            ))}
            {orphan && <option value={orphan.id}>{orphan.displayName}</option>}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-status`}>
            Status
          </label>
          <select
            id={`${id}-status`}
            className="input input--select"
            value={c.status}
            disabled={busy || next.length === 0}
            onChange={(e) => e.target.value !== c.status && void setStatus(e.target.value as ComplaintStatus)}
          >
            <option value={c.status}>{enumLabel(c.status)}</option>
            {next.map((s) => (
              <option key={s} value={s}>
                → {enumLabel(s)}
              </option>
            ))}
          </select>
        </div>
      </div>
    </li>
  );
}
