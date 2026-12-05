// Today's meals with quick IN/OUT toggles (from the dashboard's myTodayMeals).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { mealsApi } from '../../api/meals';
import type { Meal, MealDay } from '../../api/types';
import { Card } from '../../components/Bits';
import { useToast } from '../../components/Toasts';
import { MEAL_LABEL, MEALS } from '../../lib/format';
import { MealToggle } from '../meals/mealBits';

export function TodayMeals({ initial }: { initial: MealDay }) {
  const toast = useToast();
  const [day, setDay] = useState(initial);
  const [pending, setPending] = useState<Meal | null>(null);

  const toggle = async (meal: Meal) => {
    const cell = day.meals[meal];
    if (cell.locked) return;
    const before = day;
    const next = cell.status === 'IN' ? 'OUT' : 'IN';
    setPending(meal);
    setDay({ ...day, meals: { ...day.meals, [meal]: { ...cell, status: next, source: 'OVERRIDE' } } });
    try {
      setDay(await mealsApi.override(day.date, meal, next));
    } catch (e) {
      setDay(before);
      if (e instanceof ApiError && e.code === 'MEAL_LOCKED') toast.show(`${MEAL_LABEL[meal]} is locked now: its cut-off has passed.`, 'error');
      else toast.error(e);
    } finally {
      setPending(null);
    }
  };

  return (
    <Card title="Today’s meals" actions={<Link to="/meals" className="small">Whole week</Link>}>
      <div className="today-meals">
        {MEALS.map((m) => (
          <div key={m} className="today-meals__item">
            <span className="today-meals__label">{MEAL_LABEL[m]}</span>
            <MealToggle meal={m} cell={day.meals[m]} dateLabel="today" busy={pending === m} onToggle={() => void toggle(m)} />
            {day.meals[m].locked && <span className="tiny muted">Locked</span>}
          </div>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>
        Not eating? Mark it OUT before the cut-off so less food is wasted.
      </p>
    </Card>
  );
}
