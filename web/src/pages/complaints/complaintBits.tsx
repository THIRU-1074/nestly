// Labels and small views shared by the complaint pages.
import { Link } from 'react-router-dom';
import type { Complaint, ComplaintCategory, ComplaintStatus } from '../../api/types';
import { MemberName, StatusChip } from '../../components/Bits';
import { IconChat } from '../../components/Icons';
import { timeAgo } from '../../lib/format';

export const CATEGORIES: { value: ComplaintCategory; label: string }[] = [
  { value: 'PLUMBING', label: 'Plumbing' },
  { value: 'ELECTRICAL', label: 'Electrical' },
  { value: 'FOOD', label: 'Food' },
  { value: 'CLEANING', label: 'Cleaning' },
  { value: 'WIFI', label: 'Wi-Fi' },
  { value: 'FURNITURE', label: 'Furniture' },
  { value: 'SECURITY', label: 'Security' },
  { value: 'OTHER', label: 'Other' },
];

export function categoryLabel(c: ComplaintCategory): string {
  return CATEGORIES.find((x) => x.value === c)?.label ?? c;
}

export const STATUSES: ComplaintStatus[] = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];

/** Days a raiser may reopen a resolved complaint. */
export const REOPEN_DAYS = 3;

export function canReopen(c: Complaint, now = Date.now()): boolean {
  if (c.status !== 'RESOLVED' || !c.resolvedAt) return false;
  return now - new Date(c.resolvedAt).getTime() < REOPEN_DAYS * 86_400_000;
}

/** Age badge for unresolved complaints: warn after 2 days, bad after 5. */
function ageTone(c: Complaint): string {
  if (c.status === 'RESOLVED' || c.status === 'CLOSED') return '';
  const days = (Date.now() - new Date(c.createdAt).getTime()) / 86_400_000;
  if (days > 5) return 'complaint-row--late';
  if (days > 2) return 'complaint-row--aging';
  return '';
}

export function ComplaintRow({ c, showRaiser }: { c: Complaint; showRaiser?: boolean }) {
  return (
    <li className={`list__item complaint-row ${ageTone(c)}`}>
      <Link to={`/complaints/${c.id}`} className="list__link grow complaint-row__link">
        <div className="row row--between row--nowrap">
          <p className="list__title truncate">{c.title}</p>
          <StatusChip status={c.status} />
        </div>
        <div className="row small muted">
          <span>{categoryLabel(c.category)}</span>
          {c.priority === 'HIGH' && <StatusChip status="HIGH" />}
          <span>· {timeAgo(c.createdAt)}</span>
          {showRaiser && (
            <span>
              · <MemberName member={c.raisedBy} />
            </span>
          )}
          {c.assignee && <span>· with {c.assignee.displayName}</span>}
          {c.commentCount > 0 && (
            <span className="row" style={{ gap: 4 }}>
              · <IconChat size={14} /> {c.commentCount}
            </span>
          )}
        </div>
      </Link>
    </li>
  );
}
