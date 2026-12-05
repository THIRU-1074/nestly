// Menu polls with live percentages. Votes can change while a poll is open. The list refreshes
// every 20 seconds while visible so results stay current.
import { useEffect, useRef } from 'react';
import { ApiError } from '../../api/client';
import { menuApi } from '../../api/menu';
import type { Poll } from '../../api/types';
import { Card, CountUp, StatusChip } from '../../components/Bits';
import { IconCheck, IconCheckDraw, IconList } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useToast } from '../../components/Toasts';
import { useAsync } from '../../hooks/useAsync';
import { formatDateTime } from '../../lib/format';

const REFRESH_MS = 20_000;

function pct(votes: number, total: number): number {
  return total > 0 ? Math.round((votes / total) * 100) : 0;
}

function PollCard({ poll, onPoll }: { poll: Poll; onPoll: (p: Poll) => void }) {
  const toast = useToast();
  const open = poll.status === 'OPEN';

  const vote = async (optionId: number) => {
    if (!open || optionId === poll.myVote) return;
    try {
      onPoll(await menuApi.vote(poll.id, optionId));
      toast.show(poll.myVote === null ? 'Vote counted' : 'Vote changed', 'success');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'POLL_CLOSED') toast.show('This poll just closed.', 'error');
      else toast.error(e);
    }
  };

  const leader = Math.max(0, ...poll.options.map((o) => o.votes));
  // Only a vote cast here draws its check; the vote you had when the page loaded just shows.
  const loadedVote = useRef(poll.myVote);

  return (
    <Card
      title={poll.question}
      actions={<StatusChip status={poll.status} />}
    >
      <div className="stack-sm" role={open ? 'radiogroup' : undefined} aria-label={open ? poll.question : undefined}>
        {poll.options.map((o) => {
          const p = pct(o.votes, poll.totalVotes);
          const mine = poll.myVote === o.id;
          const winning = !open && o.votes === leader && leader > 0;
          return (
            <button
              key={o.id}
              type="button"
              role={open ? 'radio' : undefined}
              aria-checked={open ? mine : undefined}
              className={`poll-option ${mine ? 'poll-option--mine' : ''} ${winning ? 'poll-option--win' : ''}`}
              disabled={!open}
              onClick={() => void vote(o.id)}
            >
              <span className="poll-option__fill" style={{ transform: `scaleX(${p / 100})` }} aria-hidden="true" />
              <span className="poll-option__label">
                {mine && (o.id === loadedVote.current ? <IconCheck size={16} /> : <IconCheckDraw size={16} />)}
                {o.label}
              </span>
              <span className="poll-option__pct num">
                <CountUp value={p} format={(n) => `${n}%`} />
              </span>
            </button>
          );
        })}
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>
        {poll.totalVotes} vote{poll.totalVotes === 1 ? '' : 's'} · {open ? `closes ${formatDateTime(poll.closesAt)}` : 'closed'} · by{' '}
        {poll.createdBy.displayName}
        {open && poll.myVote !== null && ' · tap another option to change your vote'}
      </p>
    </Card>
  );
}

export function PollsPanel() {
  const polls = useAsync(() => menuApi.polls(), []);
  const { reload } = polls;

  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [reload]);

  const replace = (p: Poll) => polls.setData((list) => list?.map((x) => (x.id === p.id ? p : x)));

  return (
    <AsyncView
      state={polls}
      empty={
        <EmptyState title="No polls right now" icon={<IconList size={28} />}>
          When the kitchen asks what to cook next week, the poll shows up here.
        </EmptyState>
      }
    >
      {(list) => (
        <div className="stack">
          {list.map((p) => (
            <PollCard key={p.id} poll={p} onPoll={replace} />
          ))}
        </div>
      )}
    </AsyncView>
  );
}
