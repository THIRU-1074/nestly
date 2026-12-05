// Headcount for one day: how many plates to cook per meal, in numbers big enough to read from
// across the kitchen.
import { useState } from 'react';
import { mealsApi } from '../../../api/meals';
import type { HeadcountMeal, Meal } from '../../../api/types';
import { Chip, CountUp, MemberName } from '../../../components/Bits';
import { IconClock, IconLock, IconRefresh } from '../../../components/Icons';
import { ErrorState, Loading } from '../../../components/States';
import { useAsync } from '../../../hooks/useAsync';
import { formatDate, MEAL_LABEL, MEALS } from '../../../lib/format';

function MealBlock({ meal, data }: { meal: Meal; data: HeadcountMeal }) {
  const [showOut, setShowOut] = useState(false);
  const outList = data.outList ?? [];
  return (
    <div className={`hc-meal ${data.locked ? 'hc-meal--locked' : ''}`}>
      <div className="row row--between">
        <h3 className="hc-meal__name">{MEAL_LABEL[meal]}</h3>
        {data.locked ? (
          <Chip tone="accent">
            <IconLock size={12} /> Final
          </Chip>
        ) : (
          <Chip>
            <IconClock size={12} /> Can change
          </Chip>
        )}
      </div>
      <p className="hc-meal__num num">
        <CountUp value={data.in} fromZero />
        <span className="visually-hidden"> plates</span>
      </p>
      <p className="small ink-2">
        plates · <strong>{data.out}</strong> out of {data.total}
      </p>
      {data.outList !== undefined && data.out > 0 && (
        <>
          <button type="button" className="link-btn small" aria-expanded={showOut} onClick={() => setShowOut((s) => !s)}>
            {showOut ? 'Hide' : 'Show'} who is out ({outList.length})
          </button>
          {showOut && (
            <ul className="hc-meal__out">
              {outList.map((m) => (
                <li key={m.id}>
                  <MemberName member={m} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export function HeadcountPanel({ date, title }: { date: string; title: string }) {
  const hc = useAsync(() => mealsApi.headcount(date), [date]);

  return (
    <section className="card hc" aria-label={`${title} headcount`}>
      <header className="card__head">
        <div>
          <h2 className="card__title">{title}</h2>
          <p className="tiny muted">{formatDate(date)}</p>
        </div>
        <button type="button" className="icon-btn" onClick={hc.reload} aria-label={`Refresh ${title.toLowerCase()} headcount`}>
          <IconRefresh size={18} />
        </button>
      </header>
      {hc.error ? (
        <ErrorState error={hc.error} onRetry={hc.reload} />
      ) : !hc.data ? (
        <Loading rows={1} />
      ) : (
        <div className="hc__grid">
          {MEALS.map((m) => (
            <MealBlock key={m} meal={m} data={hc.data!.meals[m]} />
          ))}
        </div>
      )}
      {hc.data && <p className="tiny muted">Counts are final once a meal’s cut-off passes. Until then residents can still change.</p>}
    </section>
  );
}
