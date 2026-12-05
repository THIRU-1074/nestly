// One channel's messages: newest at the bottom, older pages load when scrolled to the top
// (keeping the reading position), live messages arrive through `subscribe`.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { chatApi, type ShownMessage } from '../../api/chat';
import type { ChatChannel, ChatMessage, Me } from '../../api/types';
import { Avatar } from '../../components/Bits';
import { IconChevronLeft, IconInfo, IconSend } from '../../components/Icons';
import { LockBadge } from '../../components/Lock';
import { ErrorState, Loading, Spinner } from '../../components/States';
import { useToast } from '../../components/Toasts';
import { today } from '../../lib/dates';
import { formatDate, formatTimeOfInstant } from '../../lib/format';
import { ROLE_LABEL } from '../../lib/roles';
import { MAX_BODY, PAGE_SIZE, canPost, channelTitle, dayOf, mergeMessages } from './chatBits';

type Subscribe = (fn: (m: ChatMessage) => void) => () => void;

const NEAR_BOTTOM_PX = 120;
const NEAR_TOP_PX = 48;

function dayLabel(date: string): string {
  const t = today();
  if (date === t) return 'Today';
  return formatDate(date, { weekday: 'short', day: 'numeric', month: 'short' });
}

export function Conversation({
  channel,
  me,
  subscribe,
  resync = 0,
  onRead,
  onSent,
}: {
  channel: ChatChannel;
  me: Me;
  subscribe: Subscribe;
  /** Changes after the live stream reconnects: refetch the latest page to fill the gap. */
  resync?: number;
  onRead: (channelId: number) => void;
  onSent: (m: ChatMessage) => void;
}) {
  const toast = useToast();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error>();
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [tick, setTick] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  // How to adjust scroll after the next render: stick to the bottom, or keep position after prepending.
  const pendingScroll = useRef<{ kind: 'bottom' } | { kind: 'keep'; height: number; top: number } | null>(null);
  const readTimer = useRef<number>();
  // Ids of messages that arrived while the conversation was open (sent here or live over SSE).
  // Only these slide in; history from the initial page, "load older" and resyncs stays still.
  const arrived = useRef(new Set<number>());
  const onReadRef = useRef(onRead);
  onReadRef.current = onRead;

  // Debounced so a burst of live messages sends one read receipt.
  const markRead = useCallback(() => {
    window.clearTimeout(readTimer.current);
    readTimer.current = window.setTimeout(() => {
      chatApi
        .markRead(channel.id)
        .then(() => onReadRef.current(channel.id))
        .catch(() => {
          // Not critical: the unread count corrects itself on the next load.
        });
    }, 400);
  }, [channel.id]);

  useEffect(() => () => window.clearTimeout(readTimer.current), []);

  // Initial page.
  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(undefined);
    setMessages([]);
    chatApi
      .messages(channel.id, undefined, PAGE_SIZE)
      .then((page) => {
        if (ctrl.signal.aborted) return;
        pendingScroll.current = { kind: 'bottom' };
        setMessages(page);
        setHasMore(page.length >= PAGE_SIZE);
        setLoading(false);
        markRead();
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setError(e instanceof Error ? e : new Error(String(e)));
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [channel.id, tick, markRead]);

  // After a reconnect: fetch the latest page and merge it by id, so messages sent while the
  // stream was down appear without duplicates. If the whole page is newer than anything shown
  // (a long gap), replace the list with it and let "load older" page back from there.
  const resyncSeen = useRef(resync);
  useEffect(() => {
    if (resync === resyncSeen.current) return;
    resyncSeen.current = resync;
    let cancelled = false;
    chatApi
      .messages(channel.id, undefined, PAGE_SIZE)
      .then((page) => {
        if (cancelled || page.length === 0) return;
        const el = scroller.current;
        const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
        const cur = messagesRef.current;
        const newest = cur[cur.length - 1];
        const oldestFetched = page[0];
        const gapTooLong = page.length >= PAGE_SIZE && newest !== undefined && oldestFetched !== undefined && oldestFetched.id > newest.id;
        const added = gapTooLong || page.some((m) => !cur.some((c) => c.id === m.id));
        if (!added) return;
        if (nearBottom) pendingScroll.current = { kind: 'bottom' };
        if (gapTooLong) {
          setMessages(page);
          setHasMore(true);
        } else {
          setMessages((now) => mergeMessages(now, page));
        }
        markRead();
      })
      .catch(() => {
        // Not critical: live messages keep arriving; the user can reopen the chat.
      });
    return () => {
      cancelled = true;
    };
  }, [resync, channel.id, markRead]);

  // Live messages for this channel.
  useEffect(
    () =>
      subscribe((m) => {
        if (m.channelId !== channel.id) return;
        const el = scroller.current;
        const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
        if (nearBottom || m.author.id === me.id) pendingScroll.current = { kind: 'bottom' };
        if (!messagesRef.current.some((c) => c.id === m.id)) arrived.current.add(m.id);
        setMessages((cur) => mergeMessages(cur, [m]));
        if (m.author.id !== me.id) markRead();
      }),
    [subscribe, channel.id, me.id, markRead],
  );

  useLayoutEffect(() => {
    const el = scroller.current;
    const p = pendingScroll.current;
    if (!el || !p) return;
    pendingScroll.current = null;
    if (p.kind === 'bottom') el.scrollTop = el.scrollHeight;
    else el.scrollTop = el.scrollHeight - p.height + p.top;
  }, [messages]);

  const loadOlder = async () => {
    const el = scroller.current;
    const oldest = messages[0];
    if (!oldest || loadingOlder || !hasMore) return;
    setLoadingOlder(true);
    try {
      const page = await chatApi.messages(channel.id, oldest.id, PAGE_SIZE);
      if (el) pendingScroll.current = { kind: 'keep', height: el.scrollHeight, top: el.scrollTop };
      setMessages((cur) => mergeMessages(cur, page));
      setHasMore(page.length >= PAGE_SIZE);
    } catch (e) {
      toast.error(e);
    } finally {
      setLoadingOlder(false);
    }
  };

  const onScroll = () => {
    const el = scroller.current;
    if (el && el.scrollTop < NEAR_TOP_PX) void loadOlder();
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    if (body.length > MAX_BODY) {
      toast.show(`Messages can be at most ${MAX_BODY} characters.`, 'error');
      return;
    }
    setSending(true);
    try {
      const sent = await chatApi.send(channel.id, body);
      pendingScroll.current = { kind: 'bottom' };
      if (!messagesRef.current.some((c) => c.id === sent.id)) arrived.current.add(sent.id);
      setMessages((cur) => mergeMessages(cur, [sent]));
      setDraft('');
      onSent(sent);
    } catch (err) {
      toast.error(err);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends on desktop; Shift+Enter adds a line. Phones use the send button.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(min-width: 900px)').matches) {
      e.preventDefault();
      void send();
    }
  };

  const postable = canPost(channel, me);
  const title = channelTitle(channel);

  return (
    <section className="convo" aria-label={`Conversation: ${title}`}>
      <header className="convo__head">
        <Link to="/chat" className="icon-btn convo__back" aria-label="All chats">
          <IconChevronLeft />
        </Link>
        {channel.kind === 'DM' ? (
          <Avatar name={channel.other?.displayName ?? channel.name} size={36} />
        ) : (
          <span className={`channel__hash ${channel.kind === 'ANNOUNCEMENTS' ? 'is-announce' : ''}`} aria-hidden="true">
            {channel.kind === 'ANNOUNCEMENTS' ? '!' : '#'}
          </span>
        )}
        <div className="grow">
          <h2 className="convo__title truncate">{title}</h2>
          <p className="tiny muted truncate">
            {channel.kind === 'GENERAL' && 'Everyone in your PG'}
            {channel.kind === 'ANNOUNCEMENTS' && 'Official notices from the owner and managers'}
            {channel.kind === 'DM' && (channel.other?.room ? `Room ${channel.other.room}` : channel.other ? ROLE_LABEL[channel.other.role] : 'Direct message')}
            {channel.kind === 'DM' && <LockBadge text="End-to-end encrypted" />}
          </p>
        </div>
      </header>

      <div className="convo__scroll" ref={scroller} onScroll={onScroll} aria-live="polite" aria-relevant="additions">
        {loading ? (
          <Loading rows={4} label="Loading messages" />
        ) : error ? (
          <ErrorState error={error} onRetry={() => setTick((t) => t + 1)} />
        ) : (
          <>
            {hasMore ? (
              <div className="convo__older">
                {loadingOlder ? (
                  <Spinner label="Loading older messages" />
                ) : (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => void loadOlder()}>
                    Load older messages
                  </button>
                )}
              </div>
            ) : (
              messages.length > 0 && <p className="convo__start tiny muted">This is the start of {title}.</p>
            )}
            {messages.length === 0 && (
              <div className="convo__empty">
                <p className="strong">No messages yet</p>
                <p className="small muted">{postable ? 'Say hello 👋' : 'Announcements from your PG will show up here.'}</p>
              </div>
            )}
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const day = dayOf(m.createdAt);
              const newDay = !prev || dayOf(prev.createdAt) !== day;
              const mine = m.author.id === me.id;
              const grouped = !newDay && prev?.author.id === m.author.id;
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <p className="convo__day">
                      <span>{dayLabel(day)}</span>
                    </p>
                  )}
                  <div className={`msg ${mine ? 'msg--mine' : ''} ${grouped ? 'msg--grouped' : ''} ${arrived.current.has(m.id) ? 'msg--new' : ''}`}>
                    {!mine && !grouped && channel.kind !== 'DM' && (
                      <p className="msg__author">
                        {m.author.displayName}
                        {m.author.room && <span className="muted"> · {m.author.room}</span>}
                        {m.author.role !== 'RESIDENT' && <span className="msg__role">{ROLE_LABEL[m.author.role]}</span>}
                      </p>
                    )}
                    <div className="msg__bubble">
                      <p className={`msg__body ${(m as ShownMessage).unreadable ? 'msg__body--unreadable' : ''}`}>{m.body}</p>
                      <time className="msg__time" dateTime={m.createdAt}>
                        {formatTimeOfInstant(m.createdAt)}
                      </time>
                    </div>
                  </div>
                </Fragment>
              );
            })}
          </>
        )}
      </div>

      {postable ? (
        <form className="composer" onSubmit={send}>
          <label htmlFor={`composer-${channel.id}`} className="visually-hidden">
            Message {title}
          </label>
          <textarea
            id={`composer-${channel.id}`}
            className="input composer__input"
            rows={1}
            maxLength={MAX_BODY}
            placeholder={channel.kind === 'ANNOUNCEMENTS' ? 'Write an announcement for everyone…' : `Message ${title}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={loading || !!error}
          />
          {draft.length > MAX_BODY - 200 && (
            <span className="composer__count tiny muted" aria-live="polite">
              {MAX_BODY - draft.length} left
            </span>
          )}
          <button type="submit" className="btn btn--primary composer__send" disabled={sending || !draft.trim()} aria-label="Send message">
            <IconSend size={18} />
          </button>
        </form>
      ) : (
        <p className="composer composer--readonly small muted">
          <IconInfo size={16} /> Only the owner and managers post in #announcements.
        </p>
      )}
    </section>
  );
}
