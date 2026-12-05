// Live chat over Server-Sent Events. EventSource cannot send an Authorization header, so each
// connection first fetches a single-use ticket (POST /api/chat/stream-ticket, 60 s) and opens
// /api/chat/stream?ticket=... . Any error closes the stream; a new ticket is fetched and the
// stream reopened with exponential backoff (1 s doubling to 30 s, reset after a good open).
import { useEffect, useRef, useState } from 'react';
import { chatApi } from '../api/chat';
import { ApiError } from '../api/client';
import type { ChatMessage } from '../api/types';

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'off';

const FIRST_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

/** True for errors that retrying will not fix (route not deployed, not allowed). */
function isPermanent(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 404 || e.status === 403);
}

export function useChatStream(onMessage: (m: ChatMessage) => void, enabled = true): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>(enabled ? 'connecting' : 'off');
  const handler = useRef(onMessage);
  handler.current = onMessage;

  useEffect(() => {
    if (!enabled) {
      setStatus('off');
      return;
    }
    let stopped = false;
    let source: EventSource | null = null;
    let timer: number | undefined;
    let delay = FIRST_DELAY_MS;

    const schedule = () => {
      if (stopped) return;
      setStatus('reconnecting');
      timer = window.setTimeout(() => void connect(), delay);
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    };

    const connect = async () => {
      if (stopped) return;
      let ticket: string;
      try {
        ticket = (await chatApi.streamTicket()).ticket;
      } catch (e) {
        if (stopped) return;
        if (isPermanent(e)) {
          setStatus('off');
          return;
        }
        schedule();
        return;
      }
      if (stopped) return;
      const es = new EventSource(chatApi.streamUrl(ticket));
      source = es;
      es.onopen = () => {
        delay = FIRST_DELAY_MS;
        setStatus('live');
      };
      es.addEventListener('message', (ev: MessageEvent<string>) => {
        try {
          handler.current(JSON.parse(ev.data) as ChatMessage);
        } catch {
          // Ignore malformed frames (keep-alive comments never reach this listener).
        }
      });
      es.onerror = () => {
        // The browser would retry with the same (now used) ticket; take over instead.
        es.close();
        if (source === es) source = null;
        schedule();
      };
    };

    setStatus('connecting');
    void connect();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      source?.close();
    };
  }, [enabled]);

  return status;
}
