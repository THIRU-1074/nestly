// Live chat over Server-Sent Events. EventSource cannot send an Authorization header, so each
// connection first fetches a single-use ticket (POST /api/chat/stream-ticket, 60 s) and opens
// /api/chat/stream?ticket=... . Any error closes the stream; a new ticket is fetched and the
// stream reopened with exponential backoff (1 s doubling to 30 s, reset after a good open).
//
// Messages sent while the stream was down are not replayed by the server, so every reopen after
// the first calls `onReconnect`, which refetches the latest messages and the channel list.
//
// The server also closes the stream when the device is revoked. The next ticket request then
// gets a 401 (after the client's own refresh attempt fails and clears the session); the hook
// stops reconnecting and leaves the redirect to /login to the normal auth flow.
import { useEffect, useRef, useState } from 'react';
import { chatApi, openMessage } from '../api/chat';
import { ApiError } from '../api/client';
import type { ChatMessage } from '../api/types';

export type StreamStatus = 'connecting' | 'live' | 'reconnecting' | 'off';

const FIRST_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;

/** True for errors that retrying will not fix (signed out / device revoked, not allowed, route not deployed). */
function isPermanent(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404);
}

export function useChatStream(
  onMessage: (m: ChatMessage) => void,
  enabled = true,
  onReconnect?: () => void,
): StreamStatus {
  const [status, setStatus] = useState<StreamStatus>(enabled ? 'connecting' : 'off');
  const handler = useRef(onMessage);
  handler.current = onMessage;
  const reconnectHandler = useRef(onReconnect);
  reconnectHandler.current = onReconnect;

  useEffect(() => {
    if (!enabled) {
      setStatus('off');
      return;
    }
    let stopped = false;
    let source: EventSource | null = null;
    let timer: number | undefined;
    let delay = FIRST_DELAY_MS;
    let openedBefore = false;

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
        // Catch up on anything sent during the gap (the page loaded its data before the first open).
        if (openedBefore) reconnectHandler.current?.();
        openedBefore = true;
      };
      es.addEventListener('message', (ev: MessageEvent<string>) => {
        let msg: ChatMessage;
        try {
          msg = JSON.parse(ev.data) as ChatMessage;
        } catch {
          return; // Ignore malformed frames (keep-alive comments never reach this listener).
        }
        // DM bodies arrive as ciphertext; decrypt before anyone sees them.
        void openMessage(msg).then((shown) => {
          if (!stopped) handler.current(shown);
        });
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
