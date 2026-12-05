import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { tournamentsApi } from '../../api/tournaments';
import type { Match, MemberPublic, Tournament, TournamentDetail } from '../../api/types';
import { useMe } from '../../auth/AuthContext';
import { Avatar, BusyLabel, Card, Chip, PageHeader, StatusChip } from '../../components/Bits';
import { TextField } from '../../components/Field';
import { IconTrophy } from '../../components/Icons';
import { ConfirmDialog, Modal } from '../../components/Modal';
import { AsyncView, EmptyState } from '../../components/States';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { formatDateTime } from '../../lib/format';
import { Bracket } from './Bracket';
import { canManage, isFull, registrationOpen } from './tournamentBits';

/** Tournament endpoints that return a plain Tournament keep the bracket we already have. */
function merge(prev: TournamentDetail | undefined, next: Tournament): TournamentDetail | undefined {
  return prev ? { ...prev, ...next } : prev;
}

export default function TournamentPage() {
  const { id } = useParams();
  const tournamentId = Number(id);
  const me = useMe();
  const detail = useAsync(() => tournamentsApi.get(tournamentId), [tournamentId]);
  useTitle(detail.data?.name ?? 'Tournament');
  const { busy, run } = useAction();
  const [pick, setPick] = useState<{ match: Match; winner: MemberPublic } | null>(null);
  const [score, setScore] = useState('');
  const [confirm, setConfirm] = useState<'start' | 'cancel' | null>(null);

  const setDetail = (d: TournamentDetail) => detail.setData(() => d);

  const toggleRegistration = async (t: TournamentDetail) => {
    const out = await run(
      () => (t.registered ? tournamentsApi.unregister(t.id) : tournamentsApi.register(t.id)),
      t.registered ? 'You left the tournament' : 'You are registered. Good luck!',
    );
    if (out) detail.setData((prev) => merge(prev, out));
  };

  const start = async () => {
    const out = await run(() => tournamentsApi.start(tournamentId), 'Tournament started. The bracket is ready.');
    setConfirm(null);
    if (out) setDetail(out);
  };

  const cancel = async () => {
    const out = await run(() => tournamentsApi.cancel(tournamentId), 'Tournament cancelled');
    setConfirm(null);
    if (out) detail.setData((prev) => merge(prev, out));
  };

  const record = async () => {
    if (!pick) return;
    const out = await run(
      () => tournamentsApi.recordResult(tournamentId, pick.match.id, pick.winner.id, score.trim()),
      `${pick.winner.displayName} goes through`,
    );
    if (out) {
      setDetail(out);
      setPick(null);
      setScore('');
    }
  };

  if (detail.error) {
    return (
      <div className="stack-lg">
        <PageHeader title="Tournament" back="/play?tab=tournaments" />
        <AsyncView state={detail}>{() => null}</AsyncView>
      </div>
    );
  }

  return (
    <AsyncView state={detail} rows={5}>
      {(t) => {
        const manage = canManage(t, me);
        const open = registrationOpen(t);
        return (
          <div className="stack-lg">
            <PageHeader
              title={t.name}
              subtitle={`${t.game} · starts ${formatDateTime(t.startsAt)}`}
              back="/play?tab=tournaments"
              actions={<StatusChip status={t.status} />}
            />

            {t.status === 'COMPLETED' && t.winner && (
              <div className="champion" role="status">
                <span className="champion__icon" aria-hidden="true">
                  <IconTrophy size={32} />
                </span>
                <div>
                  <p className="tiny strong champion__kicker">Champion</p>
                  <p className="champion__name">{t.winner.id === me.id ? 'You! Congratulations' : t.winner.displayName}</p>
                  {t.winner.room && t.winner.id !== me.id && <p className="small">{t.winner.room}</p>}
                </div>
              </div>
            )}

            <div className="tournament-layout">
              <Card title="About" className="tournament-layout__side">
                <div className="stack">
                  {t.description && <p className="pre-line ink-2">{t.description}</p>}
                  <dl className="kv">
                    <dt>Players</dt>
                    <dd>
                      {t.participants.length} / {t.maxPlayers}
                    </dd>
                    <dt>Registration</dt>
                    <dd>
                      {open ? 'closes' : 'closed'} {formatDateTime(t.registrationClosesAt)}
                    </dd>
                    <dt>Starts</dt>
                    <dd>{formatDateTime(t.startsAt)}</dd>
                    <dt>Organiser</dt>
                    <dd>{t.createdBy.id === me.id ? 'You' : t.createdBy.displayName}</dd>
                  </dl>
                  <div className="row">
                    {open && (t.registered || !isFull(t)) && (
                      <button
                        type="button"
                        className={`btn ${t.registered ? 'btn--ghost' : 'btn--primary'}`}
                        onClick={() => toggleRegistration(t)}
                        disabled={busy}
                      >
                        {t.registered ? 'Leave tournament' : 'Register'}
                      </button>
                    )}
                    {open && isFull(t) && !t.registered && <Chip tone="warn">Full</Chip>}
                    {manage && t.status === 'REGISTRATION' && (
                      <button
                        type="button"
                        className="btn btn--soft"
                        onClick={() => setConfirm('start')}
                        disabled={busy || t.participants.length < 2}
                        title={t.participants.length < 2 ? 'Needs at least 2 players' : undefined}
                      >
                        Start tournament
                      </button>
                    )}
                    {manage && (t.status === 'REGISTRATION' || t.status === 'IN_PROGRESS') && (
                      <button type="button" className="btn btn--danger-ghost" onClick={() => setConfirm('cancel')} disabled={busy}>
                        Cancel
                      </button>
                    )}
                  </div>
                  {manage && t.status === 'REGISTRATION' && t.participants.length < 2 && (
                    <p className="small muted">You can start once at least 2 players register.</p>
                  )}

                  <div className="stack-sm">
                    <h3 className="section-title">Players</h3>
                    {t.participants.length === 0 ? (
                      <p className="muted small">Nobody has registered yet.</p>
                    ) : (
                      <ul className="list">
                        {t.participants.map((p) => (
                          <li key={p.id} className="list__item">
                            <Avatar name={p.displayName} size={32} />
                            <span className="grow truncate">
                              {p.displayName}
                              {p.id === me.id && <span className="muted"> (you)</span>}
                            </span>
                            {p.room && <span className="tiny muted">{p.room}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </Card>

              <Card
                title="Bracket"
                className="tournament-layout__main"
                actions={manage && t.status === 'IN_PROGRESS' ? <span className="small muted">Tap a player to record the winner</span> : undefined}
              >
                {t.matches.length === 0 ? (
                  <EmptyState title={t.status === 'CANCELLED' ? 'This tournament was cancelled' : 'Bracket not drawn yet'} icon={<IconTrophy size={28} />}>
                    {t.status === 'REGISTRATION' ? 'Players are seeded at random when the organiser starts the tournament.' : null}
                  </EmptyState>
                ) : (
                  <Bracket
                    matches={t.matches}
                    rounds={t.rounds}
                    canRecord={manage && t.status === 'IN_PROGRESS'}
                    myId={me.id}
                    onPick={(match, winner) => {
                      setScore('');
                      setPick({ match, winner });
                    }}
                  />
                )}
              </Card>
            </div>

            <Modal
              open={pick !== null}
              title="Record result"
              onClose={() => setPick(null)}
              footer={
                <>
                  <button type="button" className="btn btn--ghost" onClick={() => setPick(null)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn--primary" onClick={record} disabled={busy}>
                    <BusyLabel busy={busy}>Confirm winner</BusyLabel>
                  </button>
                </>
              }
            >
              {pick && (
                <div className="stack">
                  <p>
                    <strong>{pick.winner.displayName}</strong> beat{' '}
                    {(pick.match.p1?.id === pick.winner.id ? pick.match.p2 : pick.match.p1)?.displayName ?? 'their opponent'}.
                  </p>
                  <TextField
                    label="Score (optional)"
                    value={score}
                    maxLength={40}
                    onChange={(e) => setScore(e.target.value)}
                    placeholder="29-12 or 3-1"
                    hint="Results cannot be changed later, so double-check the winner."
                  />
                </div>
              )}
            </Modal>

            <ConfirmDialog
              open={confirm === 'start'}
              title="Start the tournament?"
              message={<p>Registration closes and {t.participants.length} players are drawn into a random bracket.</p>}
              confirmLabel="Start"
              busy={busy}
              onConfirm={start}
              onClose={() => setConfirm(null)}
            />
            <ConfirmDialog
              open={confirm === 'cancel'}
              title="Cancel the tournament?"
              message={<p>Everyone registered will see it as cancelled. This cannot be undone.</p>}
              confirmLabel="Cancel tournament"
              danger
              busy={busy}
              onConfirm={cancel}
              onClose={() => setConfirm(null)}
            />
          </div>
        );
      }}
    </AsyncView>
  );
}
