// How a resident due is named everywhere: rent, extra charges and the utility charges
// ("Electricity – Nov 2026", "Internet – Nov 2026") each get a label and an icon.
import type { RentDue, RentDueKind } from '../api/types';
import { formatPeriod, formatPeriodShort } from '../lib/format';
import { IconBolt, IconPlus, IconRent, IconWifi } from './Icons';

export const DUE_KIND_LABEL: Record<RentDueKind, string> = {
  RENT: 'Rent',
  EXTRA: 'Extra charge',
  EB: 'Electricity',
  INTERNET: 'Internet',
};

/** "Electricity – Nov 2026", "Internet – Nov 2026", "Rent – December 2026". */
export function dueTitle(d: Pick<RentDue, 'kind' | 'period'>): string {
  if (d.kind === 'EB' || d.kind === 'INTERNET') return `${DUE_KIND_LABEL[d.kind]} – ${formatPeriodShort(d.period)}`;
  if (d.kind === 'EXTRA') return `Extra charge – ${formatPeriodShort(d.period)}`;
  return `Rent – ${formatPeriod(d.period)}`;
}

export function DueIcon({ kind, size = 16 }: { kind: RentDueKind; size?: number }) {
  const icon =
    kind === 'EB' ? <IconBolt size={size} /> : kind === 'INTERNET' ? <IconWifi size={size} /> : kind === 'EXTRA' ? <IconPlus size={size} /> : <IconRent size={size} />;
  return <span className={`due-icon due-icon--${kind.toLowerCase()}`}>{icon}</span>;
}

/** Icon + title, with the note (e.g. "84 units × ₹9 ÷ 2") underneath when there is one. */
export function DueLabel({ due, showNote = true }: { due: Pick<RentDue, 'kind' | 'period' | 'note'>; showNote?: boolean }) {
  return (
    <span className="due-label">
      <DueIcon kind={due.kind} />
      <span className="due-label__text">
        <span className="due-label__title">{dueTitle(due)}</span>
        {showNote && due.note && <span className="due-label__note">{due.note}</span>}
      </span>
    </span>
  );
}
