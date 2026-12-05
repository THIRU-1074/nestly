import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/AuthContext';
import { TextField } from '../../components/Field';
import { IconInfo } from '../../components/Icons';
import { useTitle } from '../../hooks/useTitle';
import { homeFor } from '../../nav';
import { DeviceState, type DeviceProblem } from './DeviceState';
import { deviceProblemOf } from './deviceError';
import { PublicShell } from './PublicShell';

export default function LoginPage() {
  useTitle('Sign in');
  const { signIn, me } = useAuth();
  const navigate = useNavigate();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [device, setDevice] = useState<DeviceProblem | null>(null);

  if (me && !device) return <Navigate to={homeFor(me.role)} replace />;

  const attempt = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const signedIn = await signIn(loginId, password);
      setDevice(null);
      navigate(homeFor(signedIn.role), { replace: true });
    } catch (e) {
      const d = deviceProblemOf(e);
      if (d) setDevice(d);
      else {
        setDevice(null);
        setError(e instanceof Error ? e.message : 'Sign-in failed');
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
    return (
      <DeviceState
        problem={device}
        busy={busy}
        onRetry={() => void attempt()}
        onBack={() => {
          setDevice(null);
          setPassword('');
        }}
      />
    );
  }

  return (
    <PublicShell>
      <div>
        <h1>Welcome back</h1>
        <p className="muted">Sign in with the member ID your PG gave you.</p>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TextField
          label="Member ID"
          name="loginId"
          autoComplete="username"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="SRV-0042"
          value={loginId}
          onChange={(e) => setLoginId(e.target.value)}
          hint="Like SRV-0042. Platform admins use their email."
          required
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && (
          <p className="field__error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy || !loginId.trim() || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <div className="notice">
        <IconInfo size={18} />
        <p className="small">
          For your safety, each account is locked to one device. The first phone you sign in on is remembered. A new phone,
          another browser, or clearing this browser’s data counts as a new device and needs your PG manager’s approval.
        </p>
      </div>
      <div className="stack-sm public__alt">
        <p>
          Got an invite code from your PG? <Link to="/join">Activate your account</Link>
        </p>
        <p>
          Run a PG? <Link to="/signup">Start your PG on Nestly</Link>
        </p>
      </div>
    </PublicShell>
  );
}
