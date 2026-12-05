import type { Meal, MealCutoff } from '../../../api/types';
import { MEAL_LABEL, MEALS, formatClock } from '../../../lib/format';

/** Per-meal cut-off: "same day" or "day before" at a time. After it, the meal locks. */
export function CutoffFields({
  value,
  errors,
  onChange,
}: {
  value: Record<Meal, MealCutoff>;
  errors: Record<string, string>;
  onChange: (next: Record<Meal, MealCutoff>) => void;
}) {
  const set = (meal: Meal, patch: Partial<MealCutoff>) => onChange({ ...value, [meal]: { ...value[meal], ...patch } });

  return (
    <div className="cutoffs">
      {MEALS.map((meal) => {
        const c = value[meal];
        const err = errors[`mealCutoffs.${meal}`];
        return (
          <fieldset key={meal} className={`cutoffs__meal ${err ? 'field--error' : ''}`}>
            <legend className="field__label">{MEAL_LABEL[meal]}</legend>
            <div className="input-group">
              <label className="visually-hidden" htmlFor={`cutoff-day-${meal}`}>
                {MEAL_LABEL[meal]} cut-off day
              </label>
              <select
                id={`cutoff-day-${meal}`}
                className="input input--select"
                value={c.dayOffset}
                onChange={(e) => set(meal, { dayOffset: e.target.value === '-1' ? -1 : 0 })}
              >
                <option value={0}>Same day</option>
                <option value={-1}>Day before</option>
              </select>
              <label className="visually-hidden" htmlFor={`cutoff-time-${meal}`}>
                {MEAL_LABEL[meal]} cut-off time
              </label>
              <input
                id={`cutoff-time-${meal}`}
                className="input"
                type="time"
                step={300}
                value={c.time}
                onChange={(e) => set(meal, { time: e.target.value })}
              />
            </div>
            <p className="field__hint">
              Locks {c.dayOffset === -1 ? 'the evening before' : 'on the day'} at {c.time ? formatClock(c.time) : '—'}
            </p>
            {err && <p className="field__error">{err}</p>}
          </fieldset>
        );
      })}
    </div>
  );
}
