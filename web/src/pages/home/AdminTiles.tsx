// Owner / manager dashboard tiles and meal headcounts.
import type { Dashboard, Headcount } from '../../api/types';
import { Card, Chip, StatTile } from '../../components/Bits';
import { IconLock } from '../../components/Icons';
import { formatDate, MEAL_LABEL, MEALS, money, num } from '../../lib/format';

function HeadcountCard({ title, hc }: { title: string; hc: Headcount }) {
  return (
    <Card title={title} actions={<span className="small muted">{formatDate(hc.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>}>
      <div className="headcount-mini">
        {MEALS.map((m) => {
          const h = hc.meals[m];
          return (
            <div key={m} className="headcount-mini__meal">
              <span className="small muted">{MEAL_LABEL[m]}</span>
              <span className="headcount-mini__num num">{num(h.in)}</span>
              <span className="tiny muted">
                {num(h.out)} out of {num(h.total)}
              </span>
              {h.locked && (
                <Chip tone="neutral">
                  <IconLock size={12} /> Locked
                </Chip>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export function AdminTiles({ d }: { d: Dashboard }) {
  const occ = d.occupancy;
  const pct = occ && occ.beds > 0 ? Math.round((occ.occupied / occ.beds) * 100) : 0;
  return (
    <div className="stack">
      <div className="tiles">
        {occ && (
          <StatTile
            label="Occupancy"
            value={`${pct}%`}
            hint={`${num(occ.occupied)} of ${num(occ.beds)} beds`}
            tone="accent"
            to="/manage/rooms"
          />
        )}
        {d.pendingPayments !== undefined && (
          <StatTile label="Payments to verify" value={num(d.pendingPayments)} tone={d.pendingPayments ? 'warn' : undefined} to="/manage/rent" />
        )}
        {d.pendingDevices !== undefined && (
          <StatTile label="Device approvals" value={num(d.pendingDevices)} tone={d.pendingDevices ? 'warn' : undefined} to="/manage/devices" />
        )}
        {d.openComplaints !== undefined && (
          <StatTile label="Open complaints" value={num(d.openComplaints)} tone={d.openComplaints ? 'bad' : 'good'} to="/manage/complaints" />
        )}
        {d.outstandingRent !== undefined && (
          <StatTile label="Rent outstanding" value={money(d.outstandingRent)} tone={d.outstandingRent ? 'warn' : 'good'} to="/manage/rent" />
        )}
      </div>
      {(d.todayHeadcount || d.tomorrowHeadcount) && (
        <div className="grid-2">
          {d.todayHeadcount && <HeadcountCard title="Eating today" hc={d.todayHeadcount} />}
          {d.tomorrowHeadcount && <HeadcountCard title="Eating tomorrow" hc={d.tomorrowHeadcount} />}
        </div>
      )}
    </div>
  );
}
