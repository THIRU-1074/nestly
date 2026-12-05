// This week's menu, day × meal, with today highlighted. Arrows page between weeks.
import { useState } from 'react';
import { menuApi } from '../../api/menu';
import type { Meal, Weekday, WeekMenu } from '../../api/types';
import { IconChevronLeft, IconChevronRight, IconMenuBook } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { addDays, mondayOf, today } from '../../lib/dates';
import { formatDate, MEAL_LABEL, MEALS, WEEKDAYS } from '../../lib/format';

function dishes(menu: WeekMenu, day: Weekday, meal: Meal): string {
  return menu.items.find((i) => i.day === day && i.meal === meal)?.dishes.trim() ?? '';
}

export function WeekMenuView() {
  const todayIso = today();
  const thisWeek = mondayOf(todayIso);
  const [weekStart, setWeekStart] = useState(thisWeek);
  const menu = useAsync(() => menuApi.week(weekStart), [weekStart]);

  const weekLabel =
    weekStart === thisWeek ? 'This week' : weekStart === addDays(thisWeek, 7) ? 'Next week' : weekStart === addDays(thisWeek, -7) ? 'Last week' : `Week of ${formatDate(weekStart, { day: 'numeric', month: 'short' })}`;

  return (
    <div className="stack">
      <div className="row row--between">
        <button type="button" className="icon-btn" aria-label="Previous week" onClick={() => setWeekStart((w) => addDays(w, -7))}>
          <IconChevronLeft />
        </button>
        <div className="center">
          <p className="strong">{weekLabel}</p>
          <p className="small muted">
            {formatDate(weekStart, { day: 'numeric', month: 'short' })} – {formatDate(addDays(weekStart, 6), { day: 'numeric', month: 'short' })}
          </p>
        </div>
        <button type="button" className="icon-btn" aria-label="Next week" onClick={() => setWeekStart((w) => addDays(w, 7))}>
          <IconChevronRight />
        </button>
      </div>

      <AsyncView
        state={menu}
        rows={4}
        isEmpty={(m) => m.items.every((i) => !i.dishes.trim())}
        empty={
          <EmptyState title="No menu for this week yet" icon={<IconMenuBook size={28} />}>
            The kitchen has not posted it. Check back soon.
          </EmptyState>
        }
      >
        {(m) => (
          <div className="menu-week">
            {WEEKDAYS.map((day, i) => {
              const date = addDays(m.weekStart || weekStart, i);
              const isToday = date === todayIso;
              return (
                <section key={day} className={`menu-day ${isToday ? 'menu-day--today' : ''}`} aria-current={isToday ? 'date' : undefined}>
                  <header className="menu-day__head">
                    <span className="strong">{formatDate(date, { weekday: 'long' })}</span>
                    <span className="small muted">{isToday ? 'Today' : formatDate(date, { day: 'numeric', month: 'short' })}</span>
                  </header>
                  <dl className="menu-day__meals">
                    {MEALS.map((meal) => {
                      const d = dishes(m, day, meal);
                      return (
                        <div key={meal} className="menu-day__meal">
                          <dt>{MEAL_LABEL[meal]}</dt>
                          <dd className={d ? '' : 'muted'}>{d || 'Not set'}</dd>
                        </div>
                      );
                    })}
                  </dl>
                </section>
              );
            })}
          </div>
        )}
      </AsyncView>
    </div>
  );
}
