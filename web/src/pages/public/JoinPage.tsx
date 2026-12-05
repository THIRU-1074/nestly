import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { TextField } from '../../components/Field';
import { IconInfo } from '../../components/Icons';
import { useTitle } from '../../hooks/useTitle';
import { homeFor } from '../../nav';
import { DeviceState, type DeviceProblem } from './DeviceState';
import { deviceProblemOf, fieldErrorsOf } from './deviceError';
import { PublicShell } from './PublicShell';

export default function JoinPage() {
  useTitle('Activate your account');
  const { join } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [inviteCode, setInviteCode] = useState(params.get('code') ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [device, setDevice] = useState<DeviceProblem | null>(null);

  const attempt = async () => {
    const local: Record<string, string> = {};
    if (inviteCode.trim().length < 6) local.inviteCode = 'Enter the 8-character code from your PG';
    if (password.length < 8) local.password = 'Use at least 8 characters';
    if (confirm !== password) local.confirm = 'Passwords do not match';
    setErrors(local);
    setError(undefined);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const me = await join({ inviteCode, password, displayName: displayName.trim() || undefined });
      navigate(homeFor(me.role), { replace: true });
    } catch (e) {
      const d = deviceProblemOf(e);
      if (d) setDevice(d);
      else {
        setErrors(fieldErrorsOf(e));
        setError(e instanceof Error ? e.message : 'Could not activate the account');
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void attempt();
  };

  if (device) {
    return <DeviceState problem={device} busy={busy} onRetry={() => navigate('/login')} onBack={() => navigate('/login')} />;
  }

  return (
    <PublicShell>
      <div>
        <h1>Activate your account</h1>
        <p className="muted">Your PG manager gave you a one-time invite code. Set a password to get started.</p>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TextField
          label="Invite code"
          name="inviteCode"
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          className="mono"
          placeholder="AB12CD34"
          maxLength={12}
          value={inviteCode}
          onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
          error={errors.inviteCode}
          required
        />
        <TextField
          label="Display name (optional)"
          name="displayName"
          autoComplete="nickname"
          maxLength={40}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          hint="What other residents see in chat and tournaments. Your phone number is never shown."
          error={errors.displayName}
        />
        <TextField
          label="New password"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          hint="At least 8 characters."
          error={errors.password}
          required
        />
        <TextField
          label="Confirm password"
          name="confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
          required
        />
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
          {busy ? 'Activating…' : 'Activate and sign in'}
        </button>
      </form>
      <div className="notice">
        <IconInfo size={18} />
        <p className="small">This phone becomes your Nestly device. Signing in elsewhere later will need your manager’s approval.</p>
      </div>
      <p className="public__alt">
        Already active? <Link to="/login">Sign in</Link>
      </p>
    </PublicShell>
  );
}
