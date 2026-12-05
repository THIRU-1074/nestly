import { mealsApi } from '../../../api/meals';
import { Card, CountUp, StatTile } from '../../../components/Bits';
import { IconLeaf } from '../../../components/Icons';
import { AsyncView } from '../../../components/States';
import { useAsync } from '../../../hooks/useAsync';
import { MEAL_LABEL, MEALS, money, num } from '../../../lib/format';

/** Plates not cooked thanks to residents marking OUT, over the last 30 days. */
export function SavingsPanel() {
  const stats = useAsync(() => mealsApi.stats(30), []);
  return (
    <Card
      title={
        <span className="row">
          <IconLeaf size={18} /> Food saved
        </span>
      }
    >
      <AsyncView state={stats} rows={1}>
        {(s) => {
          const max = Math.max(1, ...MEALS.map((m) => s.byMeal[m]));
          return (
            <div className="stack">
              <div className="tiles">
                <StatTile label={`Plates skipped (${s.days} days)`} value={<CountUp value={s.platesSkipped} format={num} fromZero />} tone="good" />
                <StatTile label="Estimated savings" value={<CountUp value={s.estimatedSavings} format={money} fromZero />} tone="accent" />
              </div>
              <ul className="savings-bars">
                {MEALS.map((m) => (
                  <li key={m} className="savings-bars__row">
                    <span className="savings-bars__label">{MEAL_LABEL[m]}</span>
                    <span className="bar grow" aria-hidden="true">
                      <span className="bar__fill" style={{ width: `${(s.byMeal[m] / max) * 100}%` }} />
                    </span>
                    <span className="num strong savings-bars__value">{num(s.byMeal[m])}</span>
                  </li>
                ))}
              </ul>
              <p className="small muted">Every plate a resident marks OUT before cut-off is food that is not cooked and thrown away.</p>
            </div>
          );
        }}
      </AsyncView>
    </Card>
  );
}
