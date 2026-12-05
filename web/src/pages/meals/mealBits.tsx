// Shared pieces for meal attendance: the IN/OUT toggle button and cut-off wording.
import { useLayoutEffect, useRef, useState } from 'react';
import type { Meal, MealCell, MealCutoff, MealSource, MealStatus } from '../../api/types';
import { IconClose, IconLeaf, IconLock, IconPlate } from '../../components/Icons';
import { formatClock, MEAL_LABEL } from '../../lib/format';
import { animate, DUR, EASE_OUT, EASE_SPRING, prefersReducedMotion, shake } from '../../lib/motion';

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
 * One meal cell: a toggle button showing IN (a plate) or OUT. Locked cells are greyed, show a
 * lock with the cut-off in their accessible name, and shake when pressed.
 *
 * Motion (the app's signature moment): whenever the status changes, from a tap or from a
 * rollback after a server error, the cell squashes and springs back while the icon spins into
 * its new state. A tap that turns a meal OUT also floats a small "1 plate saved" note.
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
  const btn = useRef<HTMLButtonElement>(null);
  const prevStatus = useRef(cell.status);
  // The status the user just asked for; tells a tap apart from a rollback.
  const intended = useRef<MealStatus | null>(null);
  // Bumped to (re)start the "1 plate saved" note; 0 means no note.
  const [savedNote, setSavedNote] = useState(0);

  useLayoutEffect(() => {
    if (prevStatus.current === cell.status) return;
    prevStatus.current = cell.status;
    const el = btn.current;
    animate(el, [{ transform: 'scale(0.9)' }, { transform: 'scale(1)' }], { duration: DUR.slow + 120, easing: EASE_SPRING });
    animate(el?.querySelector('.meal-cell__icon'), [{ transform: 'rotate(-140deg) scale(0.3)', opacity: 0 }, { transform: 'rotate(0) scale(1)', opacity: 1 }], {
      duration: DUR.slow + 80,
      easing: EASE_SPRING,
    });
    animate(el?.querySelector('.meal-cell__status'), [{ transform: 'translateY(6px)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], {
      duration: DUR.base,
      easing: EASE_OUT,
    });
    if (cell.status === 'OUT' && intended.current === 'OUT' && !prefersReducedMotion()) setSavedNote((n) => n + 1);
    intended.current = null;
  }, [cell.status]);

  const press = () => {
    if (cell.locked) {
      const el = btn.current;
      shake(el);
      animate(el?.querySelector('.meal-cell__icon'), [{ transform: 'rotate(0)' }, { transform: 'rotate(-16deg)' }, { transform: 'rotate(12deg)' }, { transform: 'rotate(-6deg)' }, { transform: 'rotate(0)' }], {
        duration: DUR.slow + 80,
        easing: 'ease-out',
      });
      return;
    }
    intended.current = isIn ? 'OUT' : 'IN';
    onToggle();
  };

  const lockedNote = cell.locked ? `Locked. ${cutoffText(cutoff)}.` : `Tap to mark ${isIn ? 'OUT' : 'IN'}.`;
  const name = `${MEAL_LABEL[meal]} on ${dateLabel}: ${isIn ? 'eating at the PG' : 'not eating'}. ${sourceLabel(cell.source)}. ${lockedNote}`;
  return (
    <button
      ref={btn}
      type="button"
      className={`meal-cell ${isIn ? 'meal-cell--in' : 'meal-cell--out'} ${cell.locked ? 'meal-cell--locked' : ''} ${compact ? 'meal-cell--compact' : ''}`}
      aria-pressed={isIn}
      aria-label={name}
      aria-disabled={cell.locked || undefined}
      title={cell.locked ? cutoffText(cutoff) : sourceLabel(cell.source)}
      disabled={busy}
      onClick={press}
    >
      <span className="meal-cell__icon" aria-hidden="true">
        {cell.locked ? <IconLock size={16} /> : isIn ? <IconPlate size={16} /> : <IconClose size={16} />}
      </span>
      <span className="meal-cell__status">{isIn ? 'IN' : 'OUT'}</span>
      {!compact && cell.source === 'LEAVE' && <span className="meal-cell__src">Leave</span>}
      {!compact && cell.source === 'OVERRIDE' && <span className="meal-cell__src">Changed</span>}
      {savedNote > 0 && (
        <span key={savedNote} className="meal-cell__saved" aria-hidden="true" onAnimationEnd={() => setSavedNote(0)}>
          <IconLeaf size={12} /> 1 plate saved
        </span>
      )}
    </button>
  );
}
