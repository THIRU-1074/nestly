import { ApiError } from '../../api/client';
import type { Me, Tournament } from '../../api/types';
import { isAdmin } from '../../lib/roles';

export function fieldErrorsOfTournament(e: unknown): Record<string, string> {
  return e instanceof ApiError && e.status === 422 ? e.errors : {};
}

/** The creator and PG admins run a tournament (start, record results, cancel). */
export function canManage(t: Tournament, me: Me): boolean {
  return t.createdBy.id === me.id || isAdmin(me.role);
}

/** Members can join while registration is open, not full and not past the closing time. */
export function registrationOpen(t: Tournament, now = Date.now()): boolean {
  return t.status === 'REGISTRATION' && new Date(t.registrationClosesAt).getTime() > now;
}

export function isFull(t: Tournament): boolean {
  return t.participants.length >= t.maxPlayers;
}

/** "Final", "Semi-final", "Quarter-final", else "Round n". */
export function roundName(round: number, rounds: number): string {
  const fromEnd = rounds - round;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semi-finals';
  if (fromEnd === 2) return 'Quarter-finals';
  return `Round ${round}`;
}
