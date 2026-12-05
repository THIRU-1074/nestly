import type { MemberAdmin } from '../../../api/types';
import { Avatar, StatusChip } from '../../../components/Bits';
import { IconChevronRight } from '../../../components/Icons';
import type { PiiView } from '../../../crypto/hooks';
import { ROLE_LABEL } from '../../../lib/roles';
import { PiiCell } from './PiiBits';

/** Members as a table on desktop; rows become cards on phones (see .rtable in manage.css). */
export function MemberTable({
  members,
  pii,
  onOpen,
}: {
  members: MemberAdmin[];
  pii: Map<number, PiiView>;
  onOpen: (m: MemberAdmin) => void;
}) {
  return (
    <div className="table-wrap">
      <table className="table rtable">
        <thead>
          <tr>
            <th scope="col">Member</th>
            <th scope="col">Role</th>
            <th scope="col">Room</th>
            <th scope="col">Status</th>
            <th scope="col">Phone</th>
            <th scope="col">
              <span className="visually-hidden">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.id} className={m.status === 'INACTIVE' ? 'is-dim' : undefined}>
              <td className="rtable__main">
                <div className="row row--nowrap">
                  <Avatar name={m.displayName} size={34} />
                  <div className="grow">
                    <button type="button" className="link-btn manage-name" onClick={() => onOpen(m)}>
                      {m.fullName}
                    </button>
                    <p className="tiny muted">
                      <span className="mono">{m.memberCode}</span>
                      {m.displayName !== m.fullName && ` · “${m.displayName}”`}
                    </p>
                  </div>
                </div>
              </td>
              <td data-label="Role">{ROLE_LABEL[m.role]}</td>
              <td data-label="Room">{m.room ?? <span className="muted">—</span>}</td>
              <td data-label="Status">
                <StatusChip status={m.status} />
              </td>
              <td data-label="Phone" className="nowrap">
                <PiiCell view={pii.get(m.id)} field="phone" />
              </td>
              <td className="rtable__action">
                <button type="button" className="icon-btn" onClick={() => onOpen(m)} aria-label={`Open ${m.fullName}`}>
                  <IconChevronRight />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
