// Weekly menu editor: a day × meal grid of dish text. Saves the whole week at once.
import { useEffect, useState } from 'react';
import { menuApi } from '../../../api/menu';
import type { Meal, MenuItem, Weekday } from '../../../api/types';
import { IconChevronLeft, IconChevronRight } from '../../../components/Icons';
import { AsyncView } from '../../../components/States';
import { useAction } from '../../../hooks/useAction';
import { useAsync } from '../../../hooks/useAsync';
import { addDays, mondayOf, today, weekdayOf } from '../../../lib/dates';
import { formatShortDate, MEAL_LABEL, MEALS, WEEKDAY_LABEL, WEEKDAYS } from '../../../lib/format';

type Grid = Record<string, string>;
const key = (d: Weekday, m: Meal) => `${d}:${m}`;

function toGrid(items: MenuItem[]): Grid {
  const g: Grid = {};
  for (const it of items) g[key(it.day, it.meal)] = it.dishes;
  return g;
}

export function MenuEditor() {
  const thisWeek = mondayOf(today());
  const [weekStart, setWeekStart] = useState(thisWeek);
  const menu = useAsync(() => menuApi.week(weekStart), [weekStart]);
  const [grid, setGrid] = useState<Grid>({});
  const [dirty, setDirty] = useState(false);
  const { busy, run } = useAction();

  useEffect(() => {
    if (menu.data) {
      setGrid(toGrid(menu.data.items));
      setDirty(false);
    }
  }, [menu.data]);

  const save = async () => {
    const items: MenuItem[] = WEEKDAYS.flatMap((day) => MEALS.map((meal) => ({ day, meal, dishes: (grid[key(day, meal)] ?? '').trim() })));
    const out = await run(() => menuApi.saveWeek({ weekStart, items }), 'Menu saved. Residents see it right away.');
    if (out) menu.setData(() => out);
  };

  const move = (days: number) => {
    if (dirty && !window.confirm('You have unsaved changes. Discard them?')) return;
    setWeekStart((w) => addDays(w, days));
  };

  const todayDow = weekStart === thisWeek ? weekdayOf(today()) : null;

  return (
    <div className="stack">
      <div className="row row--between">
        <div className="row">
          <button type="button" className="icon-btn" onClick={() => move(-7)} aria-label="Previous week">
            <IconChevronLeft />
          </button>
          <p className="strong">
            Week of {formatShortDate(weekStart)}
            {weekStart === thisWeek && <span className="muted"> (this week)</span>}
            {weekStart === addDays(thisWeek, 7) && <span className="muted"> (next week)</span>}
          </p>
          <button type="button" className="icon-btn" onClick={() => move(7)} aria-label="Next week">
            <IconChevronRight />
          </button>
        </div>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => void save()} disabled={busy || !dirty}>
          {busy ? 'Saving…' : dirty ? 'Save menu' : 'Saved'}
        </button>
      </div>

      <AsyncView state={menu} rows={4}>
        {() => (
          <div className="menu-editor" role="table" aria-label="Weekly menu">
            <div className="menu-editor__row menu-editor__row--head" role="row">
              <span role="columnheader" className="visually-hidden">
                Day
              </span>
              {MEALS.map((m) => (
                <span key={m} role="columnheader">
                  {MEAL_LABEL[m]}
                </span>
              ))}
            </div>
            {WEEKDAYS.map((d, i) => (
              <div key={d} className={`menu-editor__row ${todayDow === d ? 'is-today' : ''}`} role="row">
                <span role="rowheader" className="menu-editor__day">
                  {WEEKDAY_LABEL[d]}
                  <span className="tiny muted">{formatShortDate(addDays(weekStart, i))}</span>
                </span>
                {MEALS.map((m) => (
                  <span key={m} role="cell">
                    <label className="visually-hidden" htmlFor={`menu-${d}-${m}`}>
                      {WEEKDAY_LABEL[d]} {MEAL_LABEL[m]}
                    </label>
                    <input
                      id={`menu-${d}-${m}`}
                      className="input menu-editor__input"
                      value={grid[key(d, m)] ?? ''}
                      maxLength={200}
                      placeholder={MEAL_LABEL[m]}
                      onChange={(e) => {
                        const v = e.target.value;
                        setGrid((g) => ({ ...g, [key(d, m)]: v }));
                        setDirty(true);
                      }}
                    />
                  </span>
                ))}
              </div>
            ))}
          </div>
        )}
      </AsyncView>
    </div>
  );
}
