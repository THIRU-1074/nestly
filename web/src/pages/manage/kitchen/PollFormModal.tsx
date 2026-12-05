import { useState, type FormEvent } from 'react';
import { menuApi } from '../../../api/menu';
import type { Poll } from '../../../api/types';
import { TextField } from '../../../components/Field';
import { IconClose, IconPlus } from '../../../components/Icons';
import { BusyLabel } from '../../../components/Bits';
import { Modal } from '../../../components/Modal';
import { useToast } from '../../../components/Toasts';
import { addDays, instantToLocal, localToInstant, today } from '../../../lib/dates';
import { fieldErrors } from '../shared';

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;

export function PollFormModal({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Poll) => void }) {
  const toast = useToast();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [closesAt, setClosesAt] = useState(() => `${addDays(today(), 3)}T21:00`);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const setOption = (i: number, v: string) => setOptions((o) => o.map((x, j) => (j === i ? v : x)));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const clean = options.map((o) => o.trim()).filter(Boolean);
    const local: Record<string, string> = {};
    if (!question.trim()) local.question = 'Ask something, like “Sunday special next week?”';
    if (clean.length < MIN_OPTIONS) local.options = 'Add at least two options';
    if (new Set(clean.map((o) => o.toLowerCase())).size !== clean.length) local.options = 'Options must be different';
    if (!closesAt || new Date(localToInstant(closesAt)).getTime() <= Date.now()) local.closesAt = 'Pick a time in the future';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const poll = await menuApi.createPoll(question.trim(), clean, localToInstant(closesAt));
      toast.show('Poll is live. Residents can vote now.', 'success');
      onCreated(poll);
    } catch (err) {
      const fe = fieldErrors(err);
      if (fe) setErrors(fe);
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      title="New menu poll"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="poll-form" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy}>Start poll</BusyLabel>
          </button>
        </>
      }
    >
      <form id="poll-form" className="form" onSubmit={submit} noValidate>
        <TextField label="Question" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={200} error={errors.question} required />
        <fieldset className="manage-fieldset">
          <legend>Options</legend>
          {options.map((o, i) => (
            <div key={i} className="input-group">
              <TextField
                label={`Option ${i + 1}`}
                className="grow"
                value={o}
                maxLength={100}
                onChange={(e) => setOption(i, e.target.value)}
                placeholder={i === 0 ? 'Chicken biryani' : i === 1 ? 'Paneer butter masala' : ''}
              />
              {options.length > MIN_OPTIONS && (
                <button
                  type="button"
                  className="icon-btn poll-form__remove"
                  onClick={() => setOptions((list) => list.filter((_, j) => j !== i))}
                  aria-label={`Remove option ${i + 1}`}
                >
                  <IconClose size={18} />
                </button>
              )}
            </div>
          ))}
          {errors.options && <p className="field__error">{errors.options}</p>}
          {options.length < MAX_OPTIONS && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOptions((o) => [...o, ''])}>
              <IconPlus size={16} /> Add option
            </button>
          )}
        </fieldset>
        <TextField
          label="Voting closes"
          type="datetime-local"
          value={closesAt}
          min={instantToLocal(new Date().toISOString())}
          onChange={(e) => setClosesAt(e.target.value)}
          hint="PG time (IST)."
          error={errors.closesAt}
        />
      </form>
    </Modal>
  );
}
