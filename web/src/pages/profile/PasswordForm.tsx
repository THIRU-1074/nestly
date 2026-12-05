import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { membersApi } from '../../api/members';
import { BusyLabel, Card } from '../../components/Bits';
import { TextField } from '../../components/Field';
import { useToast } from '../../components/Toasts';
import { useDoneFlash } from '../../hooks/useAction';

export function PasswordForm() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, flashDone] = useDoneFlash();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!current) local.current = 'Enter your current password';
    if (next.length < 8) local.next = 'Use at least 8 characters';
    if (confirm !== next) local.confirm = 'Passwords do not match';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      await membersApi.changePassword(current, next);
      toast.show('Password changed', 'success');
      flashDone();
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        const fe = err.errors;
        setErrors({
          ...(fe.current ? { current: 'That is not your current password' } : {}),
          ...(fe.next ? { next: `New password ${fe.next}` } : {}),
        });
      } else {
        toast.error(err);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Change password">
      <form className="form" onSubmit={submit} noValidate>
        <TextField label="Current password" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.current} />
        <div className="form-row">
          <TextField label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} hint="At least 8 characters." error={errors.next} />
          <TextField label="Confirm new password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        </div>
        <div className="row row--end">
          <button type="submit" className="btn btn--primary" disabled={busy}>
            <BusyLabel busy={busy} done={done}>
              Change password
            </BusyLabel>
          </button>
        </div>
      </form>
    </Card>
  );
}
