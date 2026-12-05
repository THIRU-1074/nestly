import { tournamentsApi } from '../../api/tournaments';
import { useMe } from '../../auth/AuthContext';
import { Avatar, Card } from '../../components/Bits';
import { IconTrophy } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAsync } from '../../hooks/useAsync';

export function Leaderboard() {
  const me = useMe();
  const rows = useAsync(() => tournamentsApi.leaderboard(), []);

  return (
    <Card title="Leaderboard">
      <AsyncView
        state={rows}
        empty={
          <EmptyState title="No champions yet" icon={<IconTrophy size={28} />}>
            Finish a tournament and the winners show up here.
          </EmptyState>
        }
      >
        {(list) => (
          <ol className="leaderboard">
            {[...list]
              .sort((a, b) => b.titles - a.titles || b.matchWins - a.matchWins)
              .map((r, i) => (
                <li key={r.member.id} className={`leaderboard__row ${r.member.id === me.id ? 'is-me' : ''}`}>
                  <span className={`leaderboard__rank rank-${i + 1}`}>{i + 1}</span>
                  <Avatar name={r.member.displayName} size={36} />
                  <div className="grow">
                    <p className="strong truncate">
                      {r.member.displayName}
                      {r.member.id === me.id && <span className="muted"> (you)</span>}
                    </p>
                    {r.member.room && <p className="tiny muted">{r.member.room}</p>}
                  </div>
                  <div className="leaderboard__stat">
                    <span className="strong num">{r.titles}</span>
                    <span className="tiny muted">{r.titles === 1 ? 'title' : 'titles'}</span>
                  </div>
                  <div className="leaderboard__stat">
                    <span className="strong num">{r.matchWins}</span>
                    <span className="tiny muted">wins</span>
                  </div>
                </li>
              ))}
          </ol>
        )}
      </AsyncView>
    </Card>
  );
}
