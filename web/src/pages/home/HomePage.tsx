import { Link } from 'react-router-dom';
import { dashboardApi } from '../../api/dashboard';
import type { Dashboard } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { StatTile } from '../../components/Bits';
import { IconLaptop, IconMeals, IconMenuBook, IconPlay, IconRent, IconWrench } from '../../components/Icons';
import { ErrorState, Loading } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { nowClock } from '../../lib/dates';
import { money, num } from '../../lib/format';
import { isAdmin } from '../../lib/roles';
import { AdminTiles } from './AdminTiles';
import { Announcements } from './Announcements';
import { TodayMeals } from './TodayMeals';

function greeting(): string {
  const t = nowClock();
  if (t < '12:00') return 'Good morning';
  if (t < '17:00') return 'Good afternoon';
  return 'Good evening';
}

const QUICK = [
  { to: '/meals', label: 'Meals', icon: <IconMeals /> },
  { to: '/rent', label: 'Rent', icon: <IconRent /> },
  { to: '/complaints/new', label: 'Raise complaint', icon: <IconWrench /> },
  { to: '/menu', label: 'Menu', icon: <IconMenuBook /> },
  { to: '/workspace', label: 'Book a desk', icon: <IconLaptop /> },
  { to: '/play', label: 'Play area', icon: <IconPlay /> },
];

function QuickLinks({ resident }: { resident: boolean }) {
  // Meals is resident-only (owners/managers cannot opt in or out).
  const items = resident ? QUICK : QUICK.filter((q) => q.to !== '/meals');
  return (
    <nav className="quick-links" aria-label="Shortcuts">
      {items.map((q) => (
        <Link key={q.to} to={q.to} className="quick-links__item">
          <span className="quick-links__icon">{q.icon}</span>
          {q.label}
        </Link>
      ))}
    </nav>
  );
}

function ResidentTiles({ d }: { d: Dashboard }) {
  return (
    <div className="tiles">
      {d.myOutstanding !== undefined && (
        <StatTile
          label="Rent due"
          value={money(d.myOutstanding)}
          hint={d.myOutstanding > 0 ? 'Tap to pay and upload proof' : 'All paid up'}
          tone={d.myOutstanding > 0 ? 'warn' : 'good'}
          to="/rent"
        />
      )}
      {d.myOpenComplaints !== undefined && (
        <StatTile label="My open complaints" value={num(d.myOpenComplaints)} to="/complaints" />
      )}
      <StatTile label="Open polls" value={num(d.openPolls)} hint={d.openPolls ? 'Vote on next week’s menu' : undefined} to="/menu?tab=polls" />
      <StatTile label="Upcoming tournaments" value={num(d.upcomingTournaments)} to="/play?tab=tournaments" />
    </div>
  );
}

export default function HomePage() {
  useTitle('Home');
  const me = useMe();
  const dash = useAsync(() => dashboardApi.get(), []);
  const admin = isAdmin(me.role);
  const resident = me.role === 'RESIDENT';

  return (
    <div className="stack-lg">
      <header className="greeting">
        <h1 className="greeting__hello">
          {greeting()}, {me.displayName}
        </h1>
        <p className="muted">
          {me.pg?.name}
          {me.room && ` · Room ${me.room}`}
        </p>
      </header>

      {dash.error ? (
        <>
          <ErrorState error={dash.error} onRetry={dash.reload} />
          <QuickLinks resident={resident} />
        </>
      ) : !dash.data ? (
        <Loading rows={4} />
      ) : (
        <>
          {admin && dash.data.occupancy !== undefined && (
            <section className="stack-sm" aria-label="Your PG today">
              <h2 className="section-title">Your PG today</h2>
              <AdminTiles d={dash.data} />
            </section>
          )}
          {resident && dash.data.myTodayMeals && <TodayMeals initial={dash.data.myTodayMeals} />}
          <ResidentTiles d={dash.data} />
          <Announcements items={dash.data.announcements} />
          <QuickLinks resident={resident} />
        </>
      )}
    </div>
  );
}
