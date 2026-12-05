// Shared pieces for meal attendance: the IN/OUT toggle button and cut-off wording.
import type { Meal, MealCell, MealCutoff, MealSource } from '../../api/types';
import { IconCheck, IconClose, IconLock } from '../../components/Icons';
import { formatClock, MEAL_LABEL } from '../../lib/format';

/** "Locks 10:00 pm the day before" / "Locks 9:30 am the same day". */
export function cutoffText(cutoff: MealCutoff | undefined): string {
  if (!cutoff) return 'Locks at the PG’s cut-off time';
  const when = formatClock(cutoff.time);
  return cutoff.dayOffset === -1 ? `Locks ${when} the day before` : `Locks ${when} the same day`;
}

const SOURCE_LABEL: Record<MealSource, string> = {
  DEFAULT: 'Default',
  PATTERN: 'Weekly pattern',
  OVERRIDE: 'Changed by you',
  LEAVE: 'On leave',
};

export function sourceLabel(source: MealSource): string {
  return SOURCE_LABEL[source];
}

/**
 * One meal cell: a toggle button showing IN or OUT. Locked cells are disabled, greyed and show
 * a lock with the cut-off in their accessible name.
 */
export function MealToggle({
  meal,
  cell,
  dateLabel,
  cutoff,
  busy,
  onToggle,
  compact,
}: {
  meal: Meal;
  cell: MealCell;
  dateLabel: string;
  cutoff?: MealCutoff;
  busy?: boolean;
  onToggle: () => void;
  compact?: boolean;
}) {
  const isIn = cell.status === 'IN';
  const lockedNote = cell.locked ? `Locked. ${cutoffText(cutoff)}.` : `Tap to mark ${isIn ? 'OUT' : 'IN'}.`;
  const name = `${MEAL_LABEL[meal]} on ${dateLabel}: ${isIn ? 'eating at the PG' : 'not eating'}. ${sourceLabel(cell.source)}. ${lockedNote}`;
  return (
    <button
      type="button"
      className={`meal-cell ${isIn ? 'meal-cell--in' : 'meal-cell--out'} ${cell.locked ? 'meal-cell--locked' : ''} ${compact ? 'meal-cell--compact' : ''}`}
      aria-pressed={isIn}
      aria-label={name}
      title={cell.locked ? cutoffText(cutoff) : sourceLabel(cell.source)}
      disabled={cell.locked || busy}
      onClick={onToggle}
    >
      <span className="meal-cell__icon" aria-hidden="true">
        {cell.locked ? <IconLock size={16} /> : isIn ? <IconCheck size={16} /> : <IconClose size={16} />}
      </span>
      <span className="meal-cell__status">{isIn ? 'IN' : 'OUT'}</span>
      {!compact && cell.source === 'LEAVE' && <span className="meal-cell__src">Leave</span>}
      {!compact && cell.source === 'OVERRIDE' && <span className="meal-cell__src">Changed</span>}
    </button>
  );
}
