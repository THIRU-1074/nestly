// Time-grid helpers for hub bookings: 15-minute steps, at most 4 hours per booking.
import type { HubBooking } from '../../api/types';
import { fromMinutes, toMinutes } from '../../lib/dates';

export const STEP_MIN = 15;
export const MAX_BOOKING_MIN = 4 * 60;
/**
 * The bookable day, matching the server: earliest start 05:00, latest end 23:45. The timeline
 * and the booking form both use this range, so every offered slot is one the server accepts.
 */
export const DAY_START_MIN = 5 * 60;
export const DAY_END_MIN = 23 * 60 + 45;

/** Minutes since midnight to "HH:mm"; midnight at the end of the day is "24:00". */
export function clockOf(mins: number): string {
  return mins >= 24 * 60 ? '24:00' : fromMinutes(mins);
}

/** "HH:mm" options every 15 minutes between from and to (inclusive). */
export function slotOptions(fromMin = DAY_START_MIN, toMin = DAY_END_MIN): string[] {
  const out: string[] = [];
  for (let m = fromMin; m <= toMin; m += STEP_MIN) out.push(clockOf(m));
  return out;
}

export function minutesOf(hhmm: string): number {
  return hhmm === '24:00' ? 24 * 60 : toMinutes(hhmm);
}

/** Rounds a minute count up to the next 15-minute step. */
export function ceilToStep(mins: number): number {
  return Math.ceil(mins / STEP_MIN) * STEP_MIN;
}

/** Client-side check before posting; the server stays the authority (409 SLOT_TAKEN). */
export function validateSlot(start: string, end: string, existing: HubBooking[], resourceId: number): string | null {
  const s = minutesOf(start);
  const e = minutesOf(end);
  if (s < DAY_START_MIN || e > DAY_END_MIN) return `Bookings run from ${clockOf(DAY_START_MIN)} to ${clockOf(DAY_END_MIN)}.`;
  if (e <= s) return 'End time must be after the start time.';
  if (e - s > MAX_BOOKING_MIN) return 'A booking can be at most 4 hours.';
  if (s % STEP_MIN !== 0 || e % STEP_MIN !== 0) return 'Pick times on the 15-minute grid.';
  const clash = existing.find(
    (b) => b.resourceId === resourceId && minutesOf(b.start) < e && minutesOf(b.end) > s,
  );
  if (clash) return `That overlaps ${clash.member.displayName}'s booking (${clash.start}–${clash.end}).`;
  return null;
}

/** Left offset and width (percent of the visible day) for a booking bar. */
export function barGeometry(start: string, end: string): { left: number; width: number } {
  const span = DAY_END_MIN - DAY_START_MIN;
  const s = Math.max(DAY_START_MIN, minutesOf(start));
  const e = Math.min(DAY_END_MIN, minutesOf(end));
  return { left: ((s - DAY_START_MIN) / span) * 100, width: (Math.max(0, e - s) / span) * 100 };
}
