import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { membersApi } from '../../api/members';
import { BusyLabel, Card } from '../../components/Bits';
import { TextField } from '../../components/Field';
import { useToast } from '../../components/Toasts';
import { rewrapForNewPassword } from '../../crypto/account';
import { KeyError } from '../../crypto/errors';
import { useDoneFlash } from '../../hooks/useAction';
import { MIN_PASSWORD, PASSWORD_HINT } from '../../lib/password';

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
    if (next.length < MIN_PASSWORD) local.next = `Use at least ${MIN_PASSWORD} characters`;
    if (confirm !== next) local.confirm = 'Passwords do not match';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      // Your encryption key is re-wrapped under the new password in this browser and sent along.
      const privateWrap = await rewrapForNewPassword(current, next);
      await membersApi.changePassword(current, next, privateWrap);
      toast.show('Password changed', 'success');
      flashDone();
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      if (err instanceof KeyError && err.problem === 'wrong-password') {
        setErrors({ current: 'That is not your current password' });
      } else if (err instanceof ApiError && err.status === 422) {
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
          <TextField label="New password" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} hint={PASSWORD_HINT} error={errors.next} />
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
