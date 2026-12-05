// Chat: channel list plus one open conversation. Phones show one or the other depending on the
// route (/chat vs /chat/:channelId); desktops show both side by side. One SSE stream per page
// feeds the open conversation and keeps unread counts current for the others.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { chatApi } from '../../api/chat';
import type { ChatChannel, ChatMessage } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { IconChat, IconPlus } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useBadges } from '../../hooks/useBadges';
import { useChatStream, type StreamStatus } from '../../hooks/useChatStream';
import { useTitle } from '../../hooks/useTitle';
import { ChannelList } from './ChannelList';
import { sortChannels, totalUnread } from './chatBits';
import { Conversation } from './Conversation';
import { NewDmModal } from './NewDmModal';

const STATUS_TEXT: Record<StreamStatus, string> = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  off: 'Not live: reopen the page for new messages',
};

export default function ChatPage() {
  useTitle('Chat');
  const me = useMe();
  const navigate = useNavigate();
  const { channelId } = useParams();
  const openId = channelId ? Number(channelId) : null;
  const badges = useBadges();
  const channels = useAsync(() => chatApi.channels(), []);
  const [dmOpen, setDmOpen] = useState(false);
  const { setData: setChannels, reload: reloadChannels } = channels;
  const listeners = useRef(new Set<(m: ChatMessage) => void>());
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  const channelsRef = useRef(channels.data);
  channelsRef.current = channels.data;

  const subscribe = useCallback((fn: (m: ChatMessage) => void) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  /** Updates a channel's preview (and unread count unless it is open or the message is mine). */
  const bump = useCallback(
    (m: ChatMessage) => {
      const known = channelsRef.current?.some((c) => c.id === m.channelId) ?? false;
      if (!known) {
        // A DM someone just started with us: refetch to get the new channel.
        reloadChannels();
        return;
      }
      setChannels((list) =>
        list?.map((c) => {
          if (c.id !== m.channelId) return c;
          const counts = m.author.id !== me.id && openIdRef.current !== c.id;
          return { ...c, lastMessage: m, unread: counts ? c.unread + 1 : c.unread };
        }),
      );
    },
    [setChannels, reloadChannels, me.id],
  );

  // Bumped after the stream reconnects so the open conversation refetches its latest page.
  const [resync, setResync] = useState(0);
  const onReconnect = useCallback(() => {
    setResync((n) => n + 1);
    // Refresh previews and unread counts in place (no loading state; a failure keeps the old list).
    chatApi
      .channels()
      .then((list) => setChannels(() => list))
      .catch(() => {
        // The next poll or reconnect corrects it.
      });
  }, [setChannels]);

  const stream = useChatStream(
    useCallback(
      (m: ChatMessage) => {
        bump(m);
        for (const fn of listeners.current) fn(m);
      },
      [bump],
    ),
    channels.data !== undefined,
    onReconnect,
  );

  // Keep the nav badge in step with the counts shown here.
  const unread = channels.data ? totalUnread(channels.data) : null;
  useEffect(() => {
    if (unread !== null) badges.set('chat', unread);
  }, [unread, badges]);

  const onRead = useCallback(
    (id: number) => {
      setChannels((list) => list?.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
      badges.refresh();
    },
    [setChannels, badges],
  );

  const sorted = channels.data ? sortChannels(channels.data) : [];
  const open = sorted.find((c) => c.id === openId) ?? null;

  // On desktop, open #general by default instead of an empty pane.
  useEffect(() => {
    if (openId !== null || sorted.length === 0) return;
    if (window.matchMedia('(min-width: 900px)').matches) {
      const general = sorted.find((c) => c.kind === 'GENERAL') ?? sorted[0];
      if (general) navigate(`/chat/${general.id}`, { replace: true });
    }
  }, [openId, sorted, navigate]);

  const onDmOpened = (c: ChatChannel) => {
    setDmOpen(false);
    setChannels((list) => (list && !list.some((x) => x.id === c.id) ? [...list, c] : list));
    navigate(`/chat/${c.id}`);
  };

  return (
    <div className={`chat ${openId !== null ? 'chat--open' : ''}`}>
      <aside className="chat__list" aria-label="Chats">
        <header className="chat__list-head">
          <div>
            <h1 className="chat__title">Chat</h1>
            {channels.data && (
              <p className={`stream-status stream-status--${stream}`} role="status">
                <span className="dot" aria-hidden="true" /> {STATUS_TEXT[stream]}
              </p>
            )}
          </div>
          <button type="button" className="btn btn--soft btn--sm" onClick={() => setDmOpen(true)} disabled={!channels.data}>
            <IconPlus size={16} /> New DM
          </button>
        </header>
        <div className="chat__list-body">
          <AsyncView
            state={channels}
            rows={4}
            empty={
              <EmptyState title="No chats yet" icon={<IconChat size={28} />}>
                Start a direct message with someone in your PG.
              </EmptyState>
            }
          >
            {() => <ChannelList channels={sorted} myId={me.id} />}
          </AsyncView>
        </div>
      </aside>

      <div className="chat__pane">
        {open ? (
          <Conversation key={open.id} channel={open} me={me} subscribe={subscribe} resync={resync} onRead={onRead} onSent={bump} />
        ) : openId !== null && channels.data ? (
          <div className="chat__placeholder">
            <EmptyState title="Chat not found" icon={<IconChat size={28} />}>
              It may have been removed. Pick another chat.
            </EmptyState>
          </div>
        ) : (
          <div className="chat__placeholder">
            <EmptyState title="Pick a chat" icon={<IconChat size={28} />}>
              Choose #general, an announcement or a direct message.
            </EmptyState>
          </div>
        )}
      </div>

      <NewDmModal open={dmOpen} myId={me.id} onClose={() => setDmOpen(false)} onOpened={onDmOpened} />
    </div>
  );
}
