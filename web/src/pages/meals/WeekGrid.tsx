// The 7-day attendance grid: one row per day, one toggle per meal.
import { useState } from 'react';
import { ApiError } from '../../api/client';
import { mealsApi } from '../../api/meals';
import type { Meal, MealDay, MyMeals } from '../../api/types';
import { IconLock } from '../../components/Icons';
import { useToast } from '../../components/Toasts';
import { today } from '../../lib/dates';
import { formatDate, MEAL_LABEL, MEALS } from '../../lib/format';
import { cutoffText, MealToggle } from './mealBits';

export function WeekGrid({ data, onDay }: { data: MyMeals; onDay: (day: MealDay) => void }) {
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);
  const todayIso = today();

  const toggle = async (day: MealDay, meal: Meal) => {
    const cell = day.meals[meal];
    if (cell.locked) return;
    const key = `${day.date}-${meal}`;
    const next = cell.status === 'IN' ? 'OUT' : 'IN';
    setPending(key);
    // Optimistic: flip now, roll back on failure.
    onDay({ ...day, meals: { ...day.meals, [meal]: { ...cell, status: next, source: 'OVERRIDE' } } });
    try {
      onDay(await mealsApi.override(day.date, meal, next));
    } catch (e) {
      onDay(day);
      if (e instanceof ApiError && e.code === 'MEAL_LOCKED') {
        toast.show(`${MEAL_LABEL[meal]} on ${formatDate(day.date, { weekday: 'short', day: 'numeric', month: 'short' })} is locked now.`, 'error');
      } else {
        toast.error(e);
      }
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="stack">
      <div className="meal-grid" role="table" aria-label="Your meals for the next 7 days">
        <div className="meal-grid__row meal-grid__row--head" role="row">
          <span role="columnheader" className="meal-grid__corner">
            Day
          </span>
          {MEALS.map((m) => (
            <span key={m} role="columnheader" className="meal-grid__meal">
              {MEAL_LABEL[m]}
            </span>
          ))}
        </div>
        {data.days.map((day) => {
          const isToday = day.date === todayIso;
          const label = formatDate(day.date, { weekday: 'short', day: 'numeric', month: 'short' });
          return (
            <div key={day.date} className={`meal-grid__row ${isToday ? 'meal-grid__row--today' : ''}`} role="row">
              <span role="rowheader" className="meal-grid__day">
                <span className="meal-grid__dow">{isToday ? 'Today' : formatDate(day.date, { weekday: 'short' })}</span>
                <span className="meal-grid__date">{formatDate(day.date, { day: 'numeric', month: 'short' })}</span>
              </span>
              {MEALS.map((m) => (
                <span key={m} role="cell">
                  <MealToggle
                    meal={m}
                    cell={day.meals[m]}
                    dateLabel={label}
                    cutoff={data.cutoffs[m]}
                    busy={pending === `${day.date}-${m}`}
                    onToggle={() => void toggle(day, m)}
                  />
                </span>
              ))}
            </div>
          );
        })}
      </div>
      <ul className="cutoff-list" aria-label="Cut-off times">
        {MEALS.map((m) => (
          <li key={m}>
            <IconLock size={14} /> <strong>{MEAL_LABEL[m]}</strong> · {cutoffText(data.cutoffs[m])}
          </li>
        ))}
      </ul>
    </div>
  );
}
