// Formatting helpers. Money is integer rupees; dates are "YYYY-MM-DD" in PG local time
// (Asia/Kolkata); instants are ISO-8601 UTC strings.
import type { Meal, Weekday } from '../api/types';

export const ZONE = 'Asia/Kolkata';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const plain = new Intl.NumberFormat('en-IN');

/** ₹12,500 (en-IN grouping, so 1,25,000 for a lakh). */
export function money(amount: number): string {
  return rupees.format(amount);
}

export function num(n: number): string {
  return plain.format(n);
}

function utcDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

/** "Sat, 5 Dec 2026" for a "YYYY-MM-DD" date. */
export function formatDate(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...opts }).format(utcDate(iso));
}

export function formatShortDate(iso: string): string {
  return formatDate(iso, { day: 'numeric', month: 'short' });
}

/** "5 Dec, 3:45 pm" for an ISO instant, in PG time. */
export function formatDateTime(instant: string): string {
  if (!instant) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: ZONE,
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(instant));
}

export function formatTimeOfInstant(instant: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: ZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(instant));
}

/** "9:30 am" for an "HH:mm" wall-clock time. */
export function formatClock(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const d = new Date(Date.UTC(2000, 0, 1, h, m));
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(d);
}

/** "2026-12" → "December 2026". */
export function formatPeriod(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** "2026-11" → "Nov 2026". */
export function formatPeriodShort(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'short', year: 'numeric' }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** A stock quantity: up to 3 decimals, en-IN grouping ("1,250.5"). */
export function qty(n: number): string {
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(n);
}

/** "3 min ago", "2 h ago", or a date for older instants. */
export function timeAgo(instant: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(instant).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} d ago`;
  return formatDateTime(instant);
}

export const MEALS: Meal[] = ['BREAKFAST', 'LUNCH', 'DINNER'];
export const MEAL_LABEL: Record<Meal, string> = { BREAKFAST: 'Breakfast', LUNCH: 'Lunch', DINNER: 'Dinner' };

export const WEEKDAYS: Weekday[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
export const WEEKDAY_LABEL: Record<Weekday, string> = {
  MON: 'Mon',
  TUE: 'Tue',
  WED: 'Wed',
  THU: 'Thu',
  FRI: 'Fri',
  SAT: 'Sat',
  SUN: 'Sun',
};

/** Title-cases an enum such as IN_PROGRESS → "In progress". */
export function enumLabel(v: string): string {
  const s = v.replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.charAt(0) ?? '';
  const second = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  return (first + second).toUpperCase() || '?';
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
