// Picker for a direct message. Shows only what residents may see of each other: display name
// and room (never phone or email).
import { useMemo, useState } from 'react';
import { chatApi } from '../../api/chat';
import { membersApi } from '../../api/members';
import type { ChatChannel } from '../../api/types';
import { Avatar } from '../../components/Bits';
import { IconSearch } from '../../components/Icons';
import { Modal } from '../../components/Modal';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { ROLE_LABEL } from '../../lib/roles';

export function NewDmModal({
  open,
  myId,
  onClose,
  onOpened,
}: {
  open: boolean;
  myId: number;
  onClose: () => void;
  onOpened: (c: ChatChannel) => void;
}) {
  const members = useAsync(() => (open ? membersApi.list() : Promise.resolve([])), [open]);
  const [query, setQuery] = useState('');
  const { busy, run } = useAction();

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (members.data ?? [])
      .filter((m) => m.id !== myId)
      .filter((m) => !q || m.displayName.toLowerCase().includes(q) || (m.room ?? '').toLowerCase().includes(q))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [members.data, query, myId]);

  const start = async (memberId: number) => {
    const channel = await run(() => chatApi.openDm(memberId));
    if (channel) {
      setQuery('');
      onOpened(channel);
    }
  };

  return (
    <Modal open={open} title="New message" onClose={onClose}>
      <div className="stack">
        <label className="search">
          <span className="visually-hidden">Search people</span>
          <IconSearch size={18} />
          <input className="input" type="search" placeholder="Search by name or room" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <AsyncView
          state={members}
          isEmpty={() => list.length === 0}
          empty={<EmptyState title={query ? 'Nobody matches' : 'No one else here yet'}>{query ? 'Try another name or room.' : null}</EmptyState>}
        >
          {() => (
            <ul className="list dm-picker">
              {list.map((m) => (
                <li key={m.id}>
                  <button type="button" className="dm-picker__item" onClick={() => start(m.id)} disabled={busy}>
                    <Avatar name={m.displayName} size={36} />
                    <span className="grow">
                      <span className="strong">{m.displayName}</span>
                      <span className="small muted">
                        {' '}
                        {m.room ? `· ${m.room}` : m.role !== 'RESIDENT' ? `· ${ROLE_LABEL[m.role]}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </AsyncView>
      </div>
    </Modal>
  );
}
