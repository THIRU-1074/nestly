import type { ChatChannel, ChatMessage, Me } from '../../api/types';
import { today } from '../../lib/dates';
import { isAdmin } from '../../lib/roles';

export const MAX_BODY = 2000;
export const PAGE_SIZE = 50;

/** #general and #announcements first, then DMs with the most recent activity first. */
export function sortChannels(list: ChatChannel[]): ChatChannel[] {
  const rank = (c: ChatChannel) => (c.kind === 'GENERAL' ? 0 : c.kind === 'ANNOUNCEMENTS' ? 1 : 2);
  return [...list].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    const at = a.lastMessage?.createdAt ?? '';
    const bt = b.lastMessage?.createdAt ?? '';
    return bt.localeCompare(at) || a.name.localeCompare(b.name);
  });
}

export function channelTitle(c: ChatChannel): string {
  return c.kind === 'DM' ? (c.other?.displayName ?? c.name) : `#${c.name}`;
}

/** Only owners and managers may post in #announcements. */
export function canPost(c: ChatChannel, me: Me): boolean {
  return c.kind !== 'ANNOUNCEMENTS' || isAdmin(me.role);
}

/** The PG-local date of an instant, for day separators. */
export function dayOf(instant: string): string {
  return today(new Date(instant));
}

/** Appends messages that are not already present (live events can race REST responses). */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const seen = new Set(current.map((m) => m.id));
  const fresh = incoming.filter((m) => !seen.has(m.id));
  if (fresh.length === 0) return current;
  return [...current, ...fresh].sort((a, b) => a.id - b.id);
}

export function totalUnread(list: ChatChannel[]): number {
  return list.reduce((n, c) => n + c.unread, 0);
}
