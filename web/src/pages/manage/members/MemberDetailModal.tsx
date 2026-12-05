// One member's full record (including PII) and the admin actions on it.
import { useState } from 'react';
import { membersApi } from '../../../api/members';
import type { Me, MemberAdmin } from '../../../api/types';
import { Avatar, Chip, StatusChip } from '../../../components/Bits';
import { IconEdit, IconPhone, IconRefresh, IconUser } from '../../../components/Icons';
import { LockBadge } from '../../../components/Lock';
import { ConfirmDialog, Modal } from '../../../components/Modal';
import type { PiiView } from '../../../crypto/hooks';
import { PiiDetails } from './PiiBits';
import { useAction } from '../../../hooks/useAction';
import { formatDate, money } from '../../../lib/format';
import { ROLE_LABEL } from '../../../lib/roles';
import { canChangeStatus, canManage, canReinvite, canResetDevice } from './permissions';

type Pending = 'deactivate' | 'reactivate' | 'invite' | 'reset' | null;

export function MemberDetailModal({
  member,
  pii,
  me,
  onClose,
  onEdit,
  onChanged,
  onInvite,
}: {
  member: MemberAdmin;
  pii: PiiView;
  me: Me;
  onClose: () => void;
  onEdit: () => void;
  onChanged: (m: MemberAdmin) => void;
  onInvite: (code: string) => void;
}) {
  const { busy, run } = useAction();
  const [pending, setPending] = useState<Pending>(null);
  const m = member;

  const confirm = async () => {
    const action = pending;
    if (action === 'deactivate' || action === 'reactivate') {
      const out = await run(
        () => membersApi.update(m.id, { status: action === 'deactivate' ? 'INACTIVE' : 'ACTIVE' }),
        action === 'reactivate'
          ? `${m.displayName} reactivated`
          : m.status === 'INVITED'
            ? `Invite for ${m.displayName} revoked`
            : `${m.displayName} deactivated`,
      );
      if (out) onChanged(out);
    } else if (action === 'invite') {
      const out = await run(() => membersApi.regenerateInvite(m.id));
      if (out) {
        onChanged({ ...m, status: 'INVITED', deviceLabel: null, key: null });
        onInvite(out.inviteCode);
      }
    } else if (action === 'reset') {
      const out = await run(() => membersApi.resetDevice(m.id), 'Device reset. Their next sign-in binds the new phone.');
      if (out !== undefined) onChanged({ ...m, deviceLabel: null });
    }
    setPending(null);
  };

  const manageable = canManage(me, m);

  return (
    <Modal open wide title={m.fullName} onClose={onClose}>
      <div className="stack">
        <div className="row row--nowrap">
          <Avatar name={m.displayName} size={48} />
          <div className="grow">
            <p className="strong">
              {m.displayName} <span className="mono muted small">{m.memberCode}</span>
            </p>
            <div className="row">
              <Chip tone="accent">{ROLE_LABEL[m.role]}</Chip>
              <StatusChip status={m.status} />
              {m.room && <Chip>Room {m.room}</Chip>}
            </div>
          </div>
        </div>

        <dl className="kv">
          <dt>Monthly rent</dt>
          <dd>{money(m.monthlyRent)}</dd>
          <dt>Joined</dt>
          <dd>{m.joinedOn ? formatDate(m.joinedOn) : 'Not yet'}</dd>
          <dt>Device</dt>
          <dd>{m.deviceLabel ?? <span className="muted">None bound</span>}</dd>
        </dl>

        <section className="manage-pii" aria-label="Private details">
          <h3 className="section-title">
            Private details <LockBadge text="End-to-end encrypted" />
          </h3>
          <PiiDetails view={pii} />
          {m.status === 'ACTIVE' && pii.state === 'ok' && !m.key && (
            <p className="small muted">They have not set up their own key yet, so only owners and managers can read these for now.</p>
          )}
        </section>

        {manageable ? (
          <div className="row">
            <button type="button" className="btn btn--soft btn--sm" onClick={onEdit}>
              <IconEdit size={16} /> Edit details
            </button>
            {canReinvite(me, m) && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPending('invite')}>
                <IconRefresh size={16} /> {m.status === 'INVITED' ? 'New invite code' : 'Regenerate invite'}
              </button>
            )}
            {canResetDevice(me, m) && m.deviceLabel && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPending('reset')}>
                <IconPhone size={16} /> Reset device
              </button>
            )}
            {canChangeStatus(me, m) &&
              (m.status === 'ACTIVE' || m.status === 'INVITED' ? (
                <button type="button" className="btn btn--danger-ghost btn--sm" onClick={() => setPending('deactivate')}>
                  {m.status === 'INVITED' ? 'Revoke invite' : 'Deactivate'}
                </button>
              ) : (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPending('reactivate')}>
                  <IconUser size={16} /> Reactivate
                </button>
              ))}
          </div>
        ) : (
          <p className="small muted">Managers cannot change the owner or other managers.</p>
        )}
      </div>

      <ConfirmDialog
        open={pending === 'deactivate'}
        title={m.status === 'INVITED' ? `Revoke ${m.displayName}’s invite?` : `Deactivate ${m.displayName}?`}
        message={
          m.status === 'INVITED' ? (
            <>
              <p>Their invite code stops working at once and they are marked inactive.</p>
              <p>You can reactivate them later and issue a new invite code.</p>
            </>
          ) : (
            <>
              <p>They are signed out at once, vacated from {m.room ? `room ${m.room}` : 'their room'} and can no longer sign in.</p>
              <p>You can reactivate them later.</p>
            </>
          )
        }
        confirmLabel={m.status === 'INVITED' ? 'Revoke invite' : 'Deactivate'}
        danger
        busy={busy}
        onConfirm={() => void confirm()}
        onClose={() => setPending(null)}
      />
      <ConfirmDialog
        open={pending === 'reactivate'}
        title={`Reactivate ${m.displayName}?`}
        message={<p>They can sign in again from their bound device. Allot a room again from Rooms if needed.</p>}
        confirmLabel="Reactivate"
        busy={busy}
        onConfirm={() => void confirm()}
        onClose={() => setPending(null)}
      />
      <ConfirmDialog
        open={pending === 'invite'}
        title="Issue a new invite code?"
        message={
          <>
            <p>
              This <strong>resets {m.displayName}’s password and devices</strong> and signs them out. They must join again with
              the new code.
            </p>
            <p>
              Their encryption key is reset too. Their private details and direct messages are handed to their new key
              automatically the next time an owner, a manager or the other person in each chat opens Nestly.
            </p>
            <p>Any earlier invite code stops working.</p>
          </>
        }
        confirmLabel="Issue new code"
        danger
        busy={busy}
        onConfirm={() => void confirm()}
        onClose={() => setPending(null)}
      />
      <ConfirmDialog
        open={pending === 'reset'}
        title="Reset device?"
        message={
          <p>
            {m.displayName} is signed out of <strong>{m.deviceLabel ?? 'their device'}</strong>. The next phone they sign in on
            becomes their device, without needing approval.
          </p>
        }
        confirmLabel="Reset device"
        danger
        busy={busy}
        onConfirm={() => void confirm()}
        onClose={() => setPending(null)}
      />
    </Modal>
  );
}
