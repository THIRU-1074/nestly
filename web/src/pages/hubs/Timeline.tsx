// A day timeline per resource: one horizontal track (05:00 to 23:45, the bookable day) with a bar per booking.
// Each bar also carries a text label, and the list under the timeline repeats the bookings as
// text, so screen-reader users get the same information.
import { useLayoutEffect, useRef } from 'react';
import type { HubBooking, HubResource } from '../../api/types';
import { IconPlus } from '../../components/Icons';
import { formatClock } from '../../lib/format';
import { animate, DUR, EASE_SPRING } from '../../lib/motion';
import { DAY_END_MIN, DAY_START_MIN, barGeometry } from './slots';

/** Cancelling a booking collapses its bar (and list row) out before it is removed. */
export const BAR_EXIT: Keyframe[] = [
  { transform: 'scaleX(1)', opacity: 1 },
  { transform: 'scaleX(0)', opacity: 0 },
];

const HOURS: number[] = [];
for (let m = DAY_START_MIN; m <= DAY_END_MIN; m += 180) HOURS.push(m / 60);

function hourLabel(h: number): string {
  if (h === 24) return '12a';
  if (h === 12) return '12p';
  return h < 12 ? `${h}a` : `${h - 12}p`;
}

export function Timeline({
  date,
  resources,
  bookings,
  myId,
  nowPercent,
  onBook,
}: {
  /** The day shown; when it changes the bars are a new set and do not animate. */
  date: string;
  resources: HubResource[];
  bookings: HubBooking[];
  myId: number;
  /** Position of the "now" line (percent of the visible day) when viewing today. */
  nowPercent: number | null;
  onBook: (resourceId: number) => void;
}) {
  // Bars for bookings that appear after the first render (just booked) grow in from their start.
  // A different day is a new dataset, not new bookings: nothing animates then.
  const root = useRef<HTMLDivElement>(null);
  const known = useRef<{ date: string; ids: Set<number> } | null>(null);
  useLayoutEffect(() => {
    const ids = new Set(bookings.map((b) => b.id));
    const prev = known.current?.date === date ? known.current.ids : null;
    known.current = { date, ids };
    if (!prev) return;
    ids.forEach((id) => {
      if (prev.has(id)) return;
      animate(root.current?.querySelector(`.timeline__bar[data-booking="${id}"]`), [
        { transform: 'scaleX(0)', opacity: 0 },
        { transform: 'scaleX(1)', opacity: 1 },
      ], { duration: DUR.slow + 80, easing: EASE_SPRING });
    });
  }, [bookings, date]);

  return (
    <div className="timeline" aria-label="Bookings timeline" ref={root}>
      <div className="timeline__scale" aria-hidden="true">
        <span className="timeline__name" />
        <div className="timeline__ticks">
          {HOURS.map((h) => (
            <span key={h} className="timeline__tick" style={{ left: `${((h * 60 - DAY_START_MIN) / (DAY_END_MIN - DAY_START_MIN)) * 100}%` }}>
              {hourLabel(h)}
            </span>
          ))}
        </div>
      </div>
      {resources.map((r) => {
        const mine = bookings.filter((b) => b.resourceId === r.id);
        return (
          <div key={r.id} className="timeline__row">
            <div className="timeline__name">
              <span className="strong truncate">{r.name}</span>
              <button type="button" className="icon-btn icon-btn--sm" onClick={() => onBook(r.id)} aria-label={`Book ${r.name}`}>
                <IconPlus size={16} />
              </button>
            </div>
            <div className="timeline__track">
              {HOURS.map((h) => (
                <span
                  key={h}
                  className="timeline__grid"
                  aria-hidden="true"
                  style={{ left: `${((h * 60 - DAY_START_MIN) / (DAY_END_MIN - DAY_START_MIN)) * 100}%` }}
                />
              ))}
              {nowPercent !== null && <span className="timeline__now" aria-hidden="true" style={{ left: `${nowPercent}%` }} />}
              {mine.map((b) => {
                const g = barGeometry(b.start, b.end);
                return (
                  <span
                    key={b.id}
                    data-booking={b.id}
                    className={`timeline__bar ${b.member.id === myId ? 'is-mine' : ''}`}
                    style={{ left: `${g.left}%`, width: `${g.width}%` }}
                    title={`${b.member.displayName}: ${formatClock(b.start)} to ${formatClock(b.end)}`}
                  >
                    <span className="visually-hidden">
                      {r.name} booked by {b.member.displayName} from {formatClock(b.start)} to {formatClock(b.end)}
                    </span>
                    <span aria-hidden="true" className="timeline__bar-text">
                      {b.member.id === myId ? 'You' : b.member.displayName}
                    </span>
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
