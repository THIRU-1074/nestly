import { useEffect, useState, type FormEvent } from 'react';
import { tournamentsApi } from '../../api/tournaments';
import type { Tournament } from '../../api/types';
import { TextArea, TextField } from '../../components/Field';
import { BusyLabel } from '../../components/Bits';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toasts';
import { instantToLocal, localToInstant } from '../../lib/dates';
import { fieldErrorsOfTournament } from './tournamentBits';

interface Form {
  name: string;
  game: string;
  description: string;
  maxPlayers: string;
  registrationClosesAt: string;
  startsAt: string;
}

function blank(): Form {
  const now = Date.now();
  return {
    name: '',
    game: '',
    description: '',
    maxPlayers: '8',
    registrationClosesAt: instantToLocal(new Date(now + 2 * 86_400_000).toISOString()).slice(0, 11) + '20:00',
    startsAt: instantToLocal(new Date(now + 3 * 86_400_000).toISOString()).slice(0, 11) + '18:00',
  };
}

export function NewTournamentModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (t: Tournament) => void }) {
  const toast = useToast();
  const [form, setForm] = useState<Form>(blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(blank());
      setErrors({});
    }
  }, [open]);

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    const players = Number(form.maxPlayers);
    if (!form.name.trim()) local.name = 'Give the tournament a name';
    if (!form.game.trim()) local.game = 'Which game?';
    if (!Number.isInteger(players) || players < 2 || players > 64) local.maxPlayers = 'Between 2 and 64 players';
    if (!form.registrationClosesAt) local.registrationClosesAt = 'Pick a date and time';
    if (!form.startsAt) local.startsAt = 'Pick a date and time';
    if (form.registrationClosesAt && form.startsAt && form.startsAt < form.registrationClosesAt) {
      local.startsAt = 'Start after registration closes';
    }
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const t = await tournamentsApi.create({
        name: form.name.trim(),
        game: form.game.trim(),
        description: form.description.trim(),
        maxPlayers: players,
        registrationClosesAt: localToInstant(form.registrationClosesAt),
        startsAt: localToInstant(form.startsAt),
      });
      toast.show(`${t.name} created. Registration is open!`, 'success');
      onCreated(t);
    } catch (err) {
      setErrors(fieldErrorsOfTournament(err));
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="New tournament"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="tournament-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy}>Create</BusyLabel>
          </button>
        </>
      }
    >
      <form id="tournament-form" className="form" onSubmit={submit} noValidate>
        <TextField label="Name" value={form.name} onChange={set('name')} maxLength={80} placeholder="Diwali Carrom Cup" error={errors.name} required />
        <div className="form-row">
          <TextField label="Game" value={form.game} onChange={set('game')} maxLength={40} placeholder="Carrom, TT, FIFA 26…" error={errors.game} required />
          <TextField
            label="Max players"
            type="number"
            inputMode="numeric"
            min={2}
            max={64}
            value={form.maxPlayers}
            onChange={set('maxPlayers')}
            error={errors.maxPlayers}
          />
        </div>
        <div className="form-row">
          <TextField
            label="Registration closes"
            type="datetime-local"
            value={form.registrationClosesAt}
            onChange={set('registrationClosesAt')}
            error={errors.registrationClosesAt}
          />
          <TextField label="Starts" type="datetime-local" value={form.startsAt} onChange={set('startsAt')} error={errors.startsAt} />
        </div>
        <TextArea label="Details (optional)" value={form.description} onChange={set('description')} maxLength={500} rows={3} placeholder="Rules, format, prizes…" />
        <p className="small muted">Single elimination. Players are seeded at random when the tournament starts; byes move ahead automatically.</p>
      </form>
    </Modal>
  );
}
