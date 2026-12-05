import { api } from './client';
import type { ChatChannel, ChatMessage } from './types';

export const chatApi = {
  channels: () => api.get<ChatChannel[]>('/api/chat/channels'),
  openDm: (memberId: number) => api.post<ChatChannel>('/api/chat/dm', { memberId }),
  /** Oldest first. Pass `before` (a message id) to page backwards. */
  messages: (channelId: number, before?: number, limit = 50) =>
    api.get<ChatMessage[]>(`/api/chat/channels/${channelId}/messages`, { before, limit }),
  send: (channelId: number, body: string) => api.post<ChatMessage>(`/api/chat/channels/${channelId}/messages`, { body }),
  markRead: (channelId: number) => api.post<null>(`/api/chat/channels/${channelId}/read`),
  /** Single-use ticket (60 s) for the SSE stream, which cannot send an Authorization header. */
  streamTicket: () => api.post<{ ticket: string }>('/api/chat/stream-ticket'),
  streamUrl: (ticket: string) => `/api/chat/stream?ticket=${encodeURIComponent(ticket)}`,
};
