// Menu polls for the kitchen: live results, close early, start new ones.
import { useState } from 'react';
import { menuApi } from '../../../api/menu';
import type { Poll } from '../../../api/types';
import { StatusChip } from '../../../components/Bits';
import { IconMenuBook, IconPlus } from '../../../components/Icons';
import { ConfirmDialog } from '../../../components/Modal';
import { AsyncView, EmptyState } from '../../../components/States';
import { useAction } from '../../../hooks/useAction';
import { useAsync } from '../../../hooks/useAsync';
import { formatDateTime, num } from '../../../lib/format';
import { PollFormModal } from './PollFormModal';

function PollResults({ poll }: { poll: Poll }) {
  const top = Math.max(0, ...poll.options.map((o) => o.votes));
  return (
    <ul className="poll-results">
      {poll.options.map((o) => {
        const pct = poll.totalVotes ? Math.round((o.votes / poll.totalVotes) * 100) : 0;
        const leading = top > 0 && o.votes === top;
        return (
          <li key={o.id} className={`poll-results__row ${leading ? 'is-leading' : ''}`}>
            <div className="row row--between">
              <span className={leading ? 'strong' : undefined}>{o.label}</span>
              <span className="num small">
                {pct}% <span className="muted">({num(o.votes)})</span>
              </span>
            </div>
            <span className="bar" aria-hidden="true">
              <span className="bar__fill" style={{ width: `${pct}%` }} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function PollsAdmin() {
  const polls = useAsync(() => menuApi.polls(), []);
  const { busy, run } = useAction();
  const [creating, setCreating] = useState(false);
  const [closing, setClosing] = useState<Poll | null>(null);

  const replace = (p: Poll) => polls.setData((list) => list?.map((x) => (x.id === p.id ? p : x)));

  const close = async () => {
    if (!closing) return;
    const out = await run(() => menuApi.closePoll(closing.id), 'Poll closed');
    if (out) replace(out);
    setClosing(null);
  };

  return (
    <div className="stack">
      <div className="row row--end">
        <button type="button" className="btn btn--primary btn--sm" onClick={() => setCreating(true)}>
          <IconPlus size={16} /> New poll
        </button>
      </div>
      <AsyncView
        state={polls}
        empty={
          <EmptyState title="No polls yet" icon={<IconMenuBook size={28} />}>
            Ask residents what they want on next week’s menu.
          </EmptyState>
        }
      >
        {(list) => (
          <div className="grid-2">
            {list.map((p) => (
              <article key={p.id} className="card poll-card">
                <header className="row row--between row--nowrap">
                  <h3 className="poll-card__q">{p.question}</h3>
                  <StatusChip status={p.status} />
                </header>
                <p className="tiny muted">
                  {num(p.totalVotes)} vote{p.totalVotes === 1 ? '' : 's'} · {p.status === 'OPEN' ? 'closes' : 'closed'} {formatDateTime(p.closesAt)} · by{' '}
                  {p.createdBy.displayName}
                </p>
                <PollResults poll={p} />
                {p.status === 'OPEN' && (
                  <div className="row row--end">
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setClosing(p)} disabled={busy}>
                      Close poll now
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </AsyncView>

      {creating && (
        <PollFormModal
          onClose={() => setCreating(false)}
          onCreated={(p) => {
            polls.setData((list) => [p, ...(list ?? [])]);
            setCreating(false);
          }}
        />
      )}
      <ConfirmDialog
        open={closing !== null}
        title="Close this poll?"
        message={<p>Voting stops now and the current result is final.</p>}
        confirmLabel="Close poll"
        busy={busy}
        onConfirm={() => void close()}
        onClose={() => setClosing(null)}
      />
    </div>
  );
}
