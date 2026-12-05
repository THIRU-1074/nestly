// Single-elimination bracket: one column per round, one card per match. When the viewer may
// record results, each undecided match's players are buttons: tap the winner.
//
// Motion: after a result is recorded, the winner's slot flashes and, a beat later, the
// next-round slot that receives them glows, so the eye follows the player forward.
import { useLayoutEffect, useRef } from 'react';
import type { Match, MemberPublic } from '../../api/types';
import { IconTrophy } from '../../components/Icons';
import { prefersReducedMotion } from '../../lib/motion';
import { roundName } from './tournamentBits';

/** Adds a one-shot animation class (its effect lives on ::after), removing it when that ends. */
function flash(el: Element | null, cls: string) {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove(cls);
  // Force a reflow so re-adding the class restarts the animation.
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
  const done = (e: Event) => {
    if ((e as AnimationEvent).pseudoElement !== '::after') return;
    el.classList.remove(cls);
    el.removeEventListener('animationend', done);
  };
  el.addEventListener('animationend', done);
}

/** Keys ("matchId:1" / "matchId:2") of slots that just got a winner or just got filled. */
function changedSlots(before: Match[], after: Match[]): { won: string[]; filled: string[] } {
  const prev = new Map(before.map((m) => [m.id, m]));
  const won: string[] = [];
  const filled: string[] = [];
  for (const m of after) {
    const p = prev.get(m.id);
    if (!p) continue;
    if (!p.winner && m.winner) won.push(`${m.id}:${m.p1?.id === m.winner.id ? 1 : 2}`);
    if (!p.p1 && m.p1) filled.push(`${m.id}:1`);
    if (!p.p2 && m.p2) filled.push(`${m.id}:2`);
  }
  return { won, filled };
}

function PlayerSlot({
  player,
  match,
  emptyLabel,
  pickable,
  onPick,
  slot,
}: {
  player: MemberPublic | null;
  match: Match;
  emptyLabel: string;
  pickable: boolean;
  onPick: (m: Match, p: MemberPublic) => void;
  slot: 1 | 2;
}) {
  const key = `${match.id}:${slot}`;
  if (!player) return <div className="match__player is-empty" data-slot={key}>{emptyLabel}</div>;
  const won = match.winner?.id === player.id;
  const lost = match.winner !== null && !won;
  const cls = `match__player ${won ? 'is-winner' : ''} ${lost ? 'is-loser' : ''}`;
  if (pickable) {
    return (
      <button type="button" className={`${cls} is-pickable`} data-slot={key} onClick={() => onPick(match, player)} aria-label={`Record ${player.displayName} as the winner`}>
        <span className="truncate">{player.displayName}</span>
        <span className="match__pick">Winner?</span>
      </button>
    );
  }
  return (
    <div className={cls} data-slot={key}>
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

  const root = useRef<HTMLDivElement>(null);
  const before = useRef(matches);
  useLayoutEffect(() => {
    const prev = before.current;
    before.current = matches;
    if (prev === matches || !root.current) return;
    const { won, filled } = changedSlots(prev, matches);
    const at = (key: string) => root.current?.querySelector(`[data-slot="${key}"]`) ?? null;
    won.forEach((k) => flash(at(k), 'is-just-won'));
    if (filled.length === 0) return;
    const timer = window.setTimeout(() => filled.forEach((k) => flash(at(k), 'is-just-filled')), 260);
    return () => window.clearTimeout(timer);
  }, [matches]);

  return (
    <div className="bracket" role="list" aria-label="Tournament bracket" ref={root}>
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
                  <PlayerSlot player={m.p1} match={m} slot={1} emptyLabel={empty} pickable={pickable} onPick={onPick} />
                  <PlayerSlot player={m.p2} match={m} slot={2} emptyLabel={empty} pickable={pickable} onPick={onPick} />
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
