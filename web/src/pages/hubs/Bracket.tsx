// Single-elimination bracket: one column per round, one card per match. When the viewer may
// record results, each undecided match's players are buttons: tap the winner.
import type { Match, MemberPublic } from '../../api/types';
import { IconTrophy } from '../../components/Icons';
import { roundName } from './tournamentBits';

function PlayerSlot({
  player,
  match,
  emptyLabel,
  pickable,
  onPick,
}: {
  player: MemberPublic | null;
  match: Match;
  emptyLabel: string;
  pickable: boolean;
  onPick: (m: Match, p: MemberPublic) => void;
}) {
  if (!player) return <div className="match__player is-empty">{emptyLabel}</div>;
  const won = match.winner?.id === player.id;
  const lost = match.winner !== null && !won;
  const cls = `match__player ${won ? 'is-winner' : ''} ${lost ? 'is-loser' : ''}`;
  if (pickable) {
    return (
      <button type="button" className={`${cls} is-pickable`} onClick={() => onPick(match, player)} aria-label={`Record ${player.displayName} as the winner`}>
        <span className="truncate">{player.displayName}</span>
        <span className="match__pick">Winner?</span>
      </button>
    );
  }
  return (
    <div className={cls}>
      <span className="truncate">{player.displayName}</span>
      {won && <IconTrophy size={14} title="Winner" />}
    </div>
  );
}

export function Bracket({
  matches,
  rounds,
  canRecord,
  myId,
  onPick,
}: {
  matches: Match[];
  rounds: number;
  canRecord: boolean;
  myId: number;
  onPick: (m: Match, winner: MemberPublic) => void;
}) {
  const columns = Array.from({ length: rounds }, (_, i) => i + 1).map((round) => ({
    round,
    matches: matches.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot),
  }));

  return (
    <div className="bracket" role="list" aria-label="Tournament bracket">
      {columns.map((col) => (
        <section key={col.round} className="bracket__round" role="listitem" aria-label={roundName(col.round, rounds)}>
          <h3 className="bracket__title">{roundName(col.round, rounds)}</h3>
          <div className="bracket__matches">
            {col.matches.map((m) => {
              const pickable = canRecord && m.winner === null && m.p1 !== null && m.p2 !== null;
              const empty = col.round === 1 ? 'Bye' : 'TBD';
              const involvesMe = m.p1?.id === myId || m.p2?.id === myId;
              return (
                <div key={m.id} className={`match ${involvesMe ? 'is-mine' : ''} ${m.winner ? 'is-done' : ''}`}>
                  <PlayerSlot player={m.p1} match={m} emptyLabel={empty} pickable={pickable} onPick={onPick} />
                  <PlayerSlot player={m.p2} match={m} emptyLabel={empty} pickable={pickable} onPick={onPick} />
                  {m.score && <p className="match__score">{m.score}</p>}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
