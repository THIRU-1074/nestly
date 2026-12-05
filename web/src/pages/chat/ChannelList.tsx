import { NavLink } from 'react-router-dom';
import type { ChatChannel } from '../../api/types';
import { Avatar, Badge } from '../../components/Bits';
import { timeAgo } from '../../lib/format';
import { channelTitle } from './chatBits';

function preview(c: ChatChannel, myId: number): string {
  const m = c.lastMessage;
  if (!m) return c.kind === 'ANNOUNCEMENTS' ? 'Notices from your PG' : 'No messages yet';
  const who = m.author.id === myId ? 'You' : c.kind === 'DM' ? '' : m.author.displayName;
  return who ? `${who}: ${m.body}` : m.body;
}

export function ChannelList({ channels, myId }: { channels: ChatChannel[]; myId: number }) {
  return (
    <ul className="channel-list">
      {channels.map((c) => (
        <li key={c.id}>
          <NavLink to={`/chat/${c.id}`} className={`channel ${c.unread > 0 ? 'has-unread' : ''}`}>
            {c.kind === 'DM' ? (
              <Avatar name={c.other?.displayName ?? c.name} size={40} />
            ) : (
              <span className={`channel__hash ${c.kind === 'ANNOUNCEMENTS' ? 'is-announce' : ''}`} aria-hidden="true">
                {c.kind === 'ANNOUNCEMENTS' ? '!' : '#'}
              </span>
            )}
            <span className="channel__body">
              <span className="channel__top">
                <span className="channel__name truncate">
                  {channelTitle(c)}
                  {c.kind === 'DM' && c.other?.room && <span className="muted channel__room"> · {c.other.room}</span>}
                </span>
                {c.lastMessage && <span className="channel__time">{timeAgo(c.lastMessage.createdAt)}</span>}
              </span>
              <span className="channel__bottom">
                <span className="channel__preview truncate">{preview(c, myId)}</span>
                <Badge count={c.unread} label={`${c.unread} unread`} />
              </span>
            </span>
          </NavLink>
        </li>
      ))}
    </ul>
  );
}
