// What residents thought of the food over the last week, worst-rated meals first.
import { useState } from 'react';
import { menuApi } from '../../../api/menu';
import type { FeedbackSummary } from '../../../api/types';
import { Chip } from '../../../components/Bits';
import { IconStar } from '../../../components/Icons';
import { AsyncView, EmptyState } from '../../../components/States';
import { useAsync } from '../../../hooks/useAsync';
import { addDays, today } from '../../../lib/dates';
import { formatDate, MEAL_LABEL } from '../../../lib/format';

function Stars({ value }: { value: number }) {
  return (
    <span className="stars stars--static" role="img" aria-label={`${value.toFixed(1)} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <IconStar key={n} size={16} filled={value >= n - 0.25} className={value >= n - 0.25 ? 'is-on' : undefined} />
      ))}
    </span>
  );
}

function Row({ s, worst }: { s: FeedbackSummary; worst: boolean }) {
  const [open, setOpen] = useState(false);
  const withText = s.comments.filter((c) => c.comment.trim());
  return (
    <li className={`fb-row ${worst ? 'fb-row--worst' : ''}`}>
      <div className="row row--between">
        <div className="grow">
          <p className="strong">
            {MEAL_LABEL[s.meal]} · {formatDate(s.date, { weekday: 'short', day: 'numeric', month: 'short' })}
            {worst && (
              <>
                {' '}
                <Chip tone="bad">Lowest rated</Chip>
              </>
            )}
          </p>
          <p className="small ink-2">{s.dishes || <span className="muted">Menu not recorded</span>}</p>
        </div>
        <div className="fb-row__score">
          <span className="fb-row__avg num">{s.avg.toFixed(1)}</span>
          <Stars value={s.avg} />
          <span className="tiny muted">
            {s.count} rating{s.count === 1 ? '' : 's'}
          </span>
        </div>
      </div>
      {withText.length > 0 && (
        <>
          <button type="button" className="link-btn small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? 'Hide' : 'Show'} {withText.length} comment{withText.length === 1 ? '' : 's'}
          </button>
          {open && (
            <ul className="fb-row__comments">
              {withText.map((c) => (
                <li key={c.id}>
                  <span className="strong">{c.rating}★</span> “{c.comment}” <span className="muted tiny">— {c.by.displayName}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

export function FeedbackSummaryPanel() {
  const to = today();
  const from = addDays(to, -6);
  const summary = useAsync(async () => (await menuApi.feedbackSummary(from, to)).filter((s) => s.count > 0), [from, to]);

  return (
    <AsyncView
      state={summary}
      empty={
        <EmptyState title="No feedback this week" icon={<IconStar size={28} />}>
          Residents rate meals from the Menu page. Ratings from the last 7 days show up here.
        </EmptyState>
      }
    >
      {(list) => {
        const sorted = [...list].sort((a, b) => a.avg - b.avg || b.count - a.count);
        const overall = list.reduce((n, s) => n + s.avg * s.count, 0) / Math.max(1, list.reduce((n, s) => n + s.count, 0));
        const worstId = sorted[0] && sorted[0].avg < 3.5 ? `${sorted[0].date}-${sorted[0].meal}` : null;
        return (
          <div className="stack">
            <p className="row">
              <span className="fb-overall num">{overall.toFixed(1)}</span>
              <Stars value={overall} />
              <span className="small muted">average over the last 7 days, worst first</span>
            </p>
            <ul className="fb-list">
              {sorted.map((s) => (
                <Row key={`${s.date}-${s.meal}`} s={s} worst={`${s.date}-${s.meal}` === worstId} />
              ))}
            </ul>
          </div>
        );
      }}
    </AsyncView>
  );
}
