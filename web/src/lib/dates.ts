// Date arithmetic on "YYYY-MM-DD" strings in PG local time (Asia/Kolkata, no DST).
import type { Weekday } from '../api/types';
import { WEEKDAYS, ZONE } from './format';

/** Today's date in PG time. */
export function today(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** The current wall-clock time in PG time, "HH:mm". */
export function nowClock(now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function weekdayOf(iso: string): Weekday {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return WEEKDAYS[(js + 6) % 7] as Weekday;
}

/** The Monday on or before the given date. */
export function mondayOf(iso: string): string {
  const offset = WEEKDAYS.indexOf(weekdayOf(iso));
  return addDays(iso, -offset);
}

/** "YYYY-MM" for the month containing the date. */
export function periodOf(iso: string): string {
  return iso.slice(0, 7);
}

export function addMonths(period: string, months: number): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return d.toISOString().slice(0, 7);
}

/** Minutes since midnight for "HH:mm". */
export function toMinutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Converts a PG-local "YYYY-MM-DDTHH:mm" (an <input type="datetime-local"> value) to an ISO UTC
 * instant. Asia/Kolkata is a fixed +05:30.
 */
export function localToInstant(local: string): string {
  return new Date(`${local}:00+05:30`).toISOString();
}

/** The reverse of localToInstant, for pre-filling datetime-local inputs. */
export function instantToLocal(instant: string): string {
  const d = new Date(new Date(instant).getTime() + 330 * 60_000);
  return d.toISOString().slice(0, 16);
}
