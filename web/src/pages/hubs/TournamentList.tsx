import { useState } from 'react';
import { Link } from 'react-router-dom';
import { tournamentsApi } from '../../api/tournaments';
import type { Tournament } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { Card, Chip, StatusChip } from '../../components/Bits';
import { IconCalendar, IconChevronRight, IconPlus, IconTrophy, IconUsers } from '../../components/Icons';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { formatDateTime } from '../../lib/format';
import { NewTournamentModal } from './NewTournamentModal';
import { isFull, registrationOpen } from './tournamentBits';

const ORDER: Record<Tournament['status'], number> = { IN_PROGRESS: 0, REGISTRATION: 1, COMPLETED: 2, CANCELLED: 3 };

export function TournamentList() {
  const me = useMe();
  const list = useAsync(() => tournamentsApi.list(), []);
  const [creating, setCreating] = useState(false);
  const { busy, run } = useAction();

  const replace = (t: Tournament) => list.setData((all) => all?.map((x) => (x.id === t.id ? t : x)));

  const toggle = async (t: Tournament) => {
    const out = await run(
      () => (t.registered ? tournamentsApi.unregister(t.id) : tournamentsApi.register(t.id)),
      t.registered ? `You left ${t.name}` : `You are in ${t.name}. Good luck!`,
    );
    if (out) replace(out);
  };

  return (
    <div className="stack">
      <div className="row row--between">
        <p className="muted">Knock-out tournaments run by residents. Anyone can start one.</p>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => setCreating(true)}>
          <IconPlus size={16} /> New tournament
        </button>
      </div>

      <AsyncView
        state={list}
        empty={
          <EmptyState title="No tournaments yet" icon={<IconTrophy size={28} />}>
            Start one: carrom, table tennis, chess or FIFA. Your PG-mates can register right away.
          </EmptyState>
        }
      >
        {(all) => (
          <div className="grid-2">
            {[...all]
              .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.startsAt.localeCompare(b.startsAt))
              .map((t) => {
                const open = registrationOpen(t);
                const full = isFull(t);
                return (
                  <Card key={t.id} className="tournament-card">
                    <div className="row row--between row--nowrap">
                      <div className="grow">
                        <p className="tiny muted strong">{t.game}</p>
                        <h3 className="tournament-card__name">
                          <Link to={`/play/tournaments/${t.id}`} className="list__link">
                            {t.name}
                          </Link>
                        </h3>
                      </div>
                      <StatusChip status={t.status} />
                    </div>
                    <ul className="tournament-card__facts small ink-2">
                      <li>
                        <IconUsers size={16} /> {t.participants.length} / {t.maxPlayers} players
                      </li>
                      <li>
                        <IconCalendar size={16} /> Starts {formatDateTime(t.startsAt)}
                      </li>
                      {t.status === 'REGISTRATION' && (
                        <li className="muted">Registration {open ? 'closes' : 'closed'} {formatDateTime(t.registrationClosesAt)}</li>
                      )}
                    </ul>
                    {t.winner && (
                      <p className="tournament-card__winner">
                        <IconTrophy size={16} /> {t.winner.id === me.id ? 'You won!' : `${t.winner.displayName} won`}
                      </p>
                    )}
                    <div className="row row--between">
                      {t.registered ? <Chip tone="good">You are registered</Chip> : <span />}
                      <div className="row">
                        {open && (t.registered || !full) && (
                          <button
                            type="button"
                            className={`btn btn--sm ${t.registered ? 'btn--ghost' : 'btn--soft'}`}
                            onClick={() => toggle(t)}
                            disabled={busy}
                          >
                            {t.registered ? 'Leave' : 'Register'}
                          </button>
                        )}
                        {open && full && !t.registered && <Chip tone="warn">Full</Chip>}
                        <Link to={`/play/tournaments/${t.id}`} className="btn btn--ghost btn--sm" aria-label={`Open ${t.name}`}>
                          {t.status === 'REGISTRATION' ? 'Details' : 'Bracket'} <IconChevronRight size={16} />
                        </Link>
                      </div>
                    </div>
                  </Card>
                );
              })}
          </div>
        )}
      </AsyncView>

      <NewTournamentModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(t) => {
          setCreating(false);
          list.setData((all) => [t, ...(all ?? [])]);
        }}
      />
    </div>
  );
}
