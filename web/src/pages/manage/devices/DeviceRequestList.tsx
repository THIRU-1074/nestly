// A list of device-change requests with approve / reject. Used by PG admins (members' devices)
// and by the platform admin (owners' devices).
import { useState } from 'react';
import type { DeviceRequest } from '../../../api/types';
import { Avatar, Chip, StatusChip } from '../../../components/Bits';
import { IconCheck, IconClose, IconPhone } from '../../../components/Icons';
import { ConfirmDialog } from '../../../components/Modal';
import { formatDateTime, timeAgo } from '../../../lib/format';
import { ROLE_LABEL } from '../../../lib/roles';

export function DeviceRequestList({
  requests,
  busy,
  onApprove,
  onReject,
}: {
  requests: DeviceRequest[];
  busy: boolean;
  onApprove?: (r: DeviceRequest) => void;
  onReject?: (r: DeviceRequest) => void;
}) {
  const [rejecting, setRejecting] = useState<DeviceRequest | null>(null);
  const decidable = onApprove !== undefined && onReject !== undefined;

  return (
    <>
      <ul className="list">
        {requests.map((r) => (
          <li key={r.id} className="list__item device-row">
            <Avatar name={r.member.displayName} size={40} />
            <div className="grow">
              <p className="list__title">
                {r.member.displayName} <span className="mono tiny muted">{r.member.memberCode}</span>
              </p>
              <p className="small ink-2 row">
                <IconPhone size={16} />
                <span className="strong">{r.label}</span>
                <Chip>{ROLE_LABEL[r.member.role]}</Chip>
                {r.member.room && <span className="muted">Room {r.member.room}</span>}
              </p>
              <p className="tiny muted" title={formatDateTime(r.createdAt)}>
                Requested {timeAgo(r.createdAt)}
                {r.decidedAt && ` · decided ${formatDateTime(r.decidedAt)}`}
              </p>
            </div>
            {decidable && r.status === 'PENDING' ? (
              <div className="row device-row__actions">
                <button type="button" className="btn btn--danger-ghost btn--sm" onClick={() => setRejecting(r)} disabled={busy}>
                  <IconClose size={16} /> Reject
                </button>
                <button type="button" className="btn btn--good btn--sm" onClick={() => onApprove(r)} disabled={busy}>
                  <IconCheck size={16} /> Approve
                </button>
              </div>
            ) : (
              <StatusChip status={r.status} />
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={rejecting !== null}
        title="Reject this device?"
        message={
          rejecting && (
            <p>
              {rejecting.member.displayName} will not be able to sign in from <strong>{rejecting.label}</strong>. Their current
              device keeps working.
            </p>
          )
        }
        confirmLabel="Reject"
        danger
        busy={busy}
        onConfirm={() => {
          if (rejecting && onReject) onReject(rejecting);
          setRejecting(null);
        }}
        onClose={() => setRejecting(null)}
      />
    </>
  );
}
