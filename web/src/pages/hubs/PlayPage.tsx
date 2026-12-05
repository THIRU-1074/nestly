import { useSearchParams } from 'react-router-dom';
import { PageHeader, Tabs } from '../../components/Bits';
import { useTitle } from '../../hooks/useTitle';
import { BookingBoard } from './BookingBoard';
import { Leaderboard } from './Leaderboard';
import { TournamentList } from './TournamentList';

type Tab = 'book' | 'tournaments' | 'leaderboard';
const TABS: Tab[] = ['book', 'tournaments', 'leaderboard'];

/** Play area: book games and equipment, run knock-out tournaments, see the leaderboard. */
export default function PlayPage() {
  useTitle('Play area');
  // The tab lives in the URL so "back" from a tournament returns to the list.
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'book';

  return (
    <div className="stack-lg">
      <PageHeader title="Play area" subtitle="Carrom at 9? Book the board, or start a tournament with your PG-mates." />
      <Tabs<Tab>
        label="Play area sections"
        value={tab}
        onChange={(t) => setParams(t === 'book' ? {} : { tab: t }, { replace: true })}
        options={[
          { value: 'book', label: 'Book' },
          { value: 'tournaments', label: 'Tournaments' },
          { value: 'leaderboard', label: 'Leaderboard' },
        ]}
      />
      {tab === 'book' && <BookingBoard hub="PLAY" />}
      {tab === 'tournaments' && <TournamentList />}
      {tab === 'leaderboard' && <Leaderboard />}
    </div>
  );
}
