import { useState } from 'react';
import { mealsApi } from '../../api/meals';
import type { MealDay } from '../../api/types';
import { PageHeader, Tabs } from '../../components/Bits';
import { IconLeaf } from '../../components/Icons';
import { AsyncView } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { LeavesPanel } from './LeavesPanel';
import { PatternEditor } from './PatternEditor';
import { WeekGrid } from './WeekGrid';

type Tab = 'week' | 'pattern' | 'leaves';

export default function MealsPage() {
  useTitle('Meals');
  const [tab, setTab] = useState<Tab>('week');
  const meals = useAsync(() => mealsApi.mine(), []);

  const replaceDay = (day: MealDay) =>
    meals.setData((m) => (m ? { ...m, days: m.days.map((d) => (d.date === day.date ? day : d)) } : m));

  const outCount = meals.data?.days.reduce((n, d) => n + Object.values(d.meals).filter((c) => c.status === 'OUT').length, 0) ?? 0;

  return (
    <div className="stack-lg">
      <PageHeader title="Meals" subtitle="Tell the kitchen when you will eat. Every OUT you mark is one plate not cooked and wasted." />

      {meals.data && outCount > 0 && (
        <div className="notice">
          <IconLeaf size={18} />
          <p>
            You are skipping <strong>{outCount}</strong> meal{outCount === 1 ? '' : 's'} this week. Thank you for helping cut food
            waste.
          </p>
        </div>
      )}

      <Tabs<Tab>
        label="Meal settings"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'week', label: 'This week' },
          { value: 'pattern', label: 'Weekly pattern' },
          { value: 'leaves', label: 'Leaves' },
        ]}
      />

      {tab === 'leaves' ? (
        <LeavesPanel onChanged={meals.reload} />
      ) : (
        <AsyncView state={meals} rows={7}>
          {(data) =>
            tab === 'week' ? (
              <WeekGrid data={data} onDay={replaceDay} />
            ) : (
              <PatternEditor data={data} onSaved={(m) => meals.setData(() => m)} />
            )
          }
        </AsyncView>
      )}
    </div>
  );
}
