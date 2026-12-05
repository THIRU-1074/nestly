// Meal feedback: 1–5 stars and a comment for today's or a past meal (one per meal; resending
// replaces it), plus the member's own recent feedback.
import { useState, type FormEvent } from 'react';
import { menuApi } from '../../api/menu';
import type { Meal } from '../../api/types';
import { BusyLabel, Card } from '../../components/Bits';
import { SelectField, TextArea, TextField } from '../../components/Field';
import { IconStar } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { addDays, nowClock, today } from '../../lib/dates';
import { formatDate, MEAL_LABEL, MEALS } from '../../lib/format';
import { StarPicker, StarsView, type Rating } from './Stars';

/** The most recent meal that has been served by now (rough PG-time guess). */
function latestMeal(): Meal {
  const t = nowClock();
  if (t >= '19:30') return 'DINNER';
  if (t >= '12:30') return 'LUNCH';
  return 'BREAKFAST';
}

export function FeedbackPanel() {
  const mine = useAsync(() => menuApi.myFeedback(), []);
  const { busy, done, run } = useAction();
  const todayIso = today();
  const [date, setDate] = useState(todayIso);
  const [meal, setMeal] = useState<Meal>(latestMeal());
  const [rating, setRating] = useState<Rating | 0>(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rating) {
      setError('Pick a star rating');
      return;
    }
    if (date > todayIso) {
      setError('You can only rate meals that were served');
      return;
    }
    setError(undefined);
    const saved = await run(() => menuApi.sendFeedback({ date, meal, rating, comment: comment.trim() || undefined }), 'Thanks! The kitchen sees your feedback.');
    if (saved) {
      mine.setData((list) => [saved, ...(list ?? []).filter((f) => !(f.date === saved.date && f.meal === saved.meal))]);
      setRating(0);
      setComment('');
    }
  };

  return (
    <div className="grid-2">
      <Card title="Rate a meal">
        <form className="form" onSubmit={submit}>
          <div className="form-row">
            <TextField label="Date" type="date" max={todayIso} min={addDays(todayIso, -30)} value={date} onChange={(e) => setDate(e.target.value)} />
            <SelectField label="Meal" value={meal} onChange={(e) => setMeal(e.target.value as Meal)}>
              {MEALS.map((m) => (
                <option key={m} value={m}>
                  {MEAL_LABEL[m]}
                </option>
              ))}
            </SelectField>
          </div>
          <StarPicker value={rating} onChange={setRating} />
          <TextArea label="Comment (optional)" rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Sambar was too salty, chapatis were great" />
          {error && (
            <p className="field__error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy} done={done}>
              Send feedback
            </BusyLabel>
          </button>
        </form>
      </Card>

      <Card title="Your recent feedback">
        <AsyncView
          state={mine}
          empty={
            <EmptyState title="No feedback yet" icon={<IconStar size={28} />}>
              Your ratings help the kitchen cook what people actually like.
            </EmptyState>
          }
        >
          {(list) => (
            <ul className="list">
              {list.map((f) => (
                <li key={f.id} className="list__item list__item--top">
                  <div className="grow stack-sm">
                    <div className="row row--between">
                      <span className="strong">
                        {MEAL_LABEL[f.meal]} · {formatDate(f.date, { weekday: 'short', day: 'numeric', month: 'short' })}
                      </span>
                      <StarsView rating={f.rating} />
                    </div>
                    {f.comment && <p className="small ink-2">{f.comment}</p>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </AsyncView>
      </Card>
    </div>
  );
}
