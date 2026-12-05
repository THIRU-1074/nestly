// Weekly default pattern (WFH days): which meals the resident usually eats at the PG.
import { useEffect, useState } from 'react';
import { mealsApi } from '../../api/meals';
import type { Meal, MyMeals, Weekday, WeeklyPattern } from '../../api/types';
import { BusyLabel, Card } from '../../components/Bits';
import { IconInfo } from '../../components/Icons';
import { useAction } from '../../hooks/useAction';
import { MEAL_LABEL, MEALS, WEEKDAY_LABEL, WEEKDAYS } from '../../lib/format';

function samePattern(a: WeeklyPattern, b: WeeklyPattern): boolean {
  return WEEKDAYS.every((d) => MEALS.every((m) => a[d][m] === b[d][m]));
}

export function PatternEditor({ data, onSaved }: { data: MyMeals; onSaved: (m: MyMeals) => void }) {
  const [draft, setDraft] = useState<WeeklyPattern>(data.pattern);
  const { busy, done, run } = useAction();

  useEffect(() => setDraft(data.pattern), [data.pattern]);

  const flip = (day: Weekday, meal: Meal) =>
    setDraft((p) => ({ ...p, [day]: { ...p[day], [meal]: !p[day][meal] } }));

  const save = async () => {
    const out = await run(() => mealsApi.savePattern(draft), 'Weekly pattern saved');
    if (out) onSaved(out);
  };

  const dirty = !samePattern(draft, data.pattern);

  return (
    <Card title="Your usual week">
      <div className="stack">
        <div className="notice">
          <IconInfo size={18} />
          <p>
            Office days → turn lunch off. Set this once and every new week follows it, so the kitchen knows how many plates
            to cook. Changes apply only to meals that are not locked yet.
          </p>
        </div>
        <div className="pattern-grid" role="table" aria-label="Weekly meal pattern">
          <div className="pattern-grid__row pattern-grid__row--head" role="row">
            <span role="columnheader">Day</span>
            {MEALS.map((m) => (
              <span key={m} role="columnheader">
                {MEAL_LABEL[m]}
              </span>
            ))}
          </div>
          {WEEKDAYS.map((d) => (
            <div key={d} className="pattern-grid__row" role="row">
              <span role="rowheader" className="strong">
                {WEEKDAY_LABEL[d]}
              </span>
              {MEALS.map((m) => (
                <span key={m} role="cell">
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={draft[d][m]}
                      onChange={() => flip(d, m)}
                      aria-label={`${MEAL_LABEL[m]} on ${WEEKDAY_LABEL[d]}`}
                    />
                    <span className="pattern-grid__state" aria-hidden="true">
                      {draft[d][m] ? 'IN' : 'OUT'}
                    </span>
                  </label>
                </span>
              ))}
            </div>
          ))}
        </div>
        <div className="row row--end">
          <button type="button" className="btn btn--ghost" disabled={!dirty || busy} onClick={() => setDraft(data.pattern)}>
            Reset
          </button>
          <button type="button" className="btn btn--primary" disabled={!dirty || busy} onClick={() => void save()}>
            <BusyLabel busy={busy} done={done}>
              Save pattern
            </BusyLabel>
          </button>
        </div>
      </div>
    </Card>
  );
}
