// Small helpers shared by the manage pages.
import { ApiError } from '../../api/client';
import { periodOf, today } from '../../lib/dates';

/** The 422 field errors of an API failure, or null for any other failure. */
export function fieldErrors(e: unknown): Record<string, string> | null {
  if (e instanceof ApiError && e.status === 422 && Object.keys(e.errors).length > 0) return e.errors;
  return null;
}

/** "YYYY-MM" for the current month in PG time. */
export function currentPeriod(): string {
  return periodOf(today());
}

/** Parses a whole-rupee amount typed by a person; NaN when it is not a non-negative integer. */
export function parseRupees(text: string): number {
  const clean = text.replace(/[₹,\s]/g, '');
  if (!/^\d+$/.test(clean)) return Number.NaN;
  return Number(clean);
}

export const PHONE_RE = /^[+0-9 ]{8,16}$/;
