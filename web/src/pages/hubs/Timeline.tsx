// A day timeline per resource: one horizontal track (05:00 to 23:45, the bookable day) with a bar per booking.
// Each bar also carries a text label, and the list under the timeline repeats the bookings as
// text, so screen-reader users get the same information.
import type { HubBooking, HubResource } from '../../api/types';
import { IconPlus } from '../../components/Icons';
import { formatClock } from '../../lib/format';
import { DAY_END_MIN, DAY_START_MIN, barGeometry } from './slots';

const HOURS: number[] = [];
for (let m = DAY_START_MIN; m <= DAY_END_MIN; m += 180) HOURS.push(m / 60);

function hourLabel(h: number): string {
  if (h === 24) return '12a';
  if (h === 12) return '12p';
  return h < 12 ? `${h}a` : `${h - 12}p`;
}

export function Timeline({
  resources,
  bookings,
  myId,
  nowPercent,
  onBook,
}: {
  resources: HubResource[];
  bookings: HubBooking[];
  myId: number;
  /** Position of the "now" line (percent of the visible day) when viewing today. */
  nowPercent: number | null;
  onBook: (resourceId: number) => void;
}) {
  return (
    <div className="timeline" aria-label="Bookings timeline">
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
