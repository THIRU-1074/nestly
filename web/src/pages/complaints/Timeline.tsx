// The complaint's history: raised, then each comment or status change in order. Entries added
// while the page is open get a brief highlight (status changes) or fade in (comments).
import { useRef } from 'react';
import type { ComplaintDetail } from '../../api/types';
import { Avatar, StatusChip } from '../../components/Bits';
import { enumLabel, formatDateTime } from '../../lib/format';

export function Timeline({ complaint }: { complaint: ComplaintDetail }) {
  const loaded = useRef(new Set(complaint.comments.map((c) => c.id)));
  const fresh = (id: number, status: boolean) => (loaded.current.has(id) ? '' : status ? 'timeline__item--fresh-status' : 'timeline__item--fresh');
  return (
    <ol className="timeline" aria-label="Updates">
      <li className="timeline__item timeline__item--status">
        <span className="timeline__dot" aria-hidden="true" />
        <div className="timeline__body">
          <p className="small">
            <strong>{complaint.raisedBy.displayName}</strong> raised this complaint
          </p>
          <p className="tiny muted">{formatDateTime(complaint.createdAt)}</p>
        </div>
      </li>
      {complaint.comments.map((c) => (
        <li key={c.id} className={`timeline__item ${c.statusChange ? 'timeline__item--status' : ''} ${fresh(c.id, !!c.statusChange)}`}>
          {c.statusChange ? <span className="timeline__dot" aria-hidden="true" /> : <Avatar name={c.author.displayName} size={28} />}
          <div className="timeline__body">
            {c.statusChange && (
              <p className="small row">
                <strong>{c.author.displayName}</strong> moved it to <StatusChip status={c.statusChange} />
              </p>
            )}
            {!c.statusChange && (
              <p className="small">
                <strong>{c.author.displayName}</strong>
                {c.author.role !== 'RESIDENT' && <span className="muted"> · {enumLabel(c.author.role.replace('PG_', ''))}</span>}
              </p>
            )}
            {c.body && <p className={`pre-line ${c.statusChange ? 'small ink-2' : 'timeline__comment'}`}>{c.body}</p>}
            <p className="tiny muted">{formatDateTime(c.createdAt)}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
