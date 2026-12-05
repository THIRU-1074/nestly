import { Link } from 'react-router-dom';
import type { ChatMessage } from '../../api/types';
import { Avatar, Card } from '../../components/Bits';
import { EmptyState } from '../../components/States';
import { timeAgo } from '../../lib/format';

export function Announcements({ items }: { items: ChatMessage[] }) {
  return (
    <Card title="Announcements" actions={<Link to="/chat" className="small">Open chat</Link>}>
      {items.length === 0 ? (
        <EmptyState title="No announcements">Notices from your PG manager show up here.</EmptyState>
      ) : (
        <ul className="list">
          {items.map((m) => (
            <li key={m.id} className="list__item list__item--top">
              <Avatar name={m.author.displayName} size={32} />
              <div className="grow">
                <p className="small">
                  <strong>{m.author.displayName}</strong> <span className="muted">· {timeAgo(m.createdAt)}</span>
                </p>
                <p className="pre-line announce__body">{m.body}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
