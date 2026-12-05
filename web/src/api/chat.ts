// Chat API. DMs are end-to-end encrypted: this layer decrypts DM bodies (lists, history, previews
// and live SSE messages) and encrypts what you send, so pages only ever see plaintext.
// #general and #announcements stay plaintext.
import { knownChannel, rememberChannel, sealForChannel, tryOpenMessage, unreadable, type KeyPost, type ShownMessage } from '../crypto/dm';
import { api, ApiError } from './client';
import type { ChatChannel, ChatMessage } from './types';

export type { ShownMessage } from '../crypto/dm';

const raw = {
  channels: () => api.get<ChatChannel[]>('/api/chat/channels'),
  postKeys: (p: KeyPost) => api.post<ChatChannel>(`/api/chat/channels/${p.channelId}/keys`, { gen: p.gen, wraps: p.wraps }),
};

let refreshing: Promise<void> | null = null;
/** One shared refetch of channel key info (a new generation, or a re-wrap for my new key). */
function refreshKeys(): Promise<void> {
  if (!refreshing) {
    refreshing = raw
      .channels()
      .then((list) => list.forEach(rememberChannel))
      .catch(() => undefined)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

/** Decrypts one message, refetching channel keys once when they are missing or stale. */
export async function openMessage(m: ChatMessage): Promise<ShownMessage> {
  const first = await tryOpenMessage(m);
  if (first) return first;
  await refreshKeys();
  return (await tryOpenMessage(m)) ?? unreadable(m);
}

async function openChannel(c: ChatChannel): Promise<ChatChannel> {
  rememberChannel(c);
  return c.lastMessage ? { ...c, lastMessage: await openMessage(c.lastMessage) } : c;
}

export const chatApi = {
  channels: async () => Promise.all((await raw.channels()).map(openChannel)),
  openDm: async (memberId: number) => openChannel(await api.post<ChatChannel>('/api/chat/dm', { memberId })),
  /** Oldest first. Pass `before` (a message id) to page backwards. */
  messages: async (channelId: number, before?: number, limit = 50) =>
    Promise.all((await api.get<ChatMessage[]>(`/api/chat/channels/${channelId}/messages`, { before, limit })).map(openMessage)),
  send: async (channelId: number, body: string): Promise<ShownMessage> => {
    if (!knownChannel(channelId)) await refreshKeys();
    let wire = body;
    const channel = knownChannel(channelId);
    if (channel?.kind === 'DM') {
      const myId = api.currentMe?.id ?? 0;
      try {
        wire = await sealForChannel(channel, myId, body, raw.postKeys);
      } catch (e) {
        // Someone changed the chat key at the same moment: refetch and try once more.
        if (!(e instanceof ApiError && e.status === 409)) throw e;
        await refreshKeys();
        wire = await sealForChannel(knownChannel(channelId) as ChatChannel, myId, body, raw.postKeys);
      }
    }
    const sent = await api.post<ChatMessage>(`/api/chat/channels/${channelId}/messages`, { body: wire });
    return sent.encrypted ? { ...sent, body } : sent;
  },
  markRead: (channelId: number) => api.post<null>(`/api/chat/channels/${channelId}/read`),
  /** Single-use ticket (60 s) for the SSE stream, which cannot send an Authorization header. */
  streamTicket: () => api.post<{ ticket: string }>('/api/chat/stream-ticket'),
  streamUrl: (ticket: string) => `/api/chat/stream?ticket=${encodeURIComponent(ticket)}`,
};

