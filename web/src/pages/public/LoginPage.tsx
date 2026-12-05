import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { BusyLabel } from '../../components/Bits';
import { PasswordField, TextField } from '../../components/Field';
import { IconAlert } from '../../components/Icons';
import { useTitle } from '../../hooks/useTitle';
import { prefersReducedMotion } from '../../lib/motion';
import { homeFor } from '../../nav';
import { DeviceState, type DeviceProblem } from './DeviceState';
import { deviceProblemOf } from './deviceError';
import { DeviceNote, PublicShell } from './PublicShell';

const DEMO_ACCOUNTS = [
  { id: 'SRV-0001', role: 'Owner' },
  { id: 'SRV-0002', role: 'Manager' },
  { id: 'SRV-0003', role: 'Kitchen' },
  { id: 'SRV-0005', role: 'Resident' },
];

/** How long the button's check shows before the app opens. */
const SUCCESS_BEAT_MS = 450;

export default function LoginPage() {
  useTitle('Sign in');
  const { signIn, me } = useAuth();
  const navigate = useNavigate();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [badCredentials, setBadCredentials] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [done, setDone] = useState(false);
  const [device, setDevice] = useState<DeviceProblem | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  // True from submit until we navigate, so a fresh session does not redirect before the check shows.
  const signingIn = useRef(false);

  if (me && !device && !signingIn.current) return <Navigate to={homeFor(me.role)} replace />;

  const attempt = async () => {
    signingIn.current = true;
    setBusy(true);
    setError(undefined);
    setBadCredentials(false);
    try {
      const signedIn = await signIn(loginId, password, (s) => setUnlocking(s === 'unlocking'));
      setUnlocking(false);
      setDevice(null);
      setBusy(false);
      // A brief check on the button, then into the app.
      if (!prefersReducedMotion()) {
        setDone(true);
        await new Promise((r) => window.setTimeout(r, SUCCESS_BEAT_MS));
      }
      navigate(homeFor(signedIn.role), { replace: true });
    } catch (e) {
      signingIn.current = false;
      setBusy(false);
      setUnlocking(false);
      const d = deviceProblemOf(e);
      if (d) setDevice(d);
      else {
        setDevice(null);
        if (e instanceof ApiError && e.code === 'BAD_CREDENTIALS') {
          setBadCredentials(true);
          setError('That member ID and password do not match. Check both and try again; passwords are case-sensitive.');
        } else {
          setError(e instanceof Error ? e.message : 'Sign-in failed');
        }
      }
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void attempt();
  };

  const fillDemo = (id: string) => {
    setLoginId(id);
    setError(undefined);
    setBadCredentials(false);
    passwordRef.current?.focus();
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

  // Member IDs show in capitals as you type; anything with an @ is an email and keeps its case.
  // (The value itself is uppercased on submit by normaliseLoginId.)
  const isEmail = loginId.includes('@');

  return (
    <PublicShell entrance>
      <div>
        <h1>Welcome back</h1>
        <p className="muted">Sign in with the member ID your PG gave you.</p>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TextField
          label="Member ID"
          name="loginId"
          autoComplete="username"
          autoCapitalize={isEmail ? 'none' : 'characters'}
          spellCheck={false}
          placeholder="SRV-0042"
          className={isEmail ? '' : 'field--caps'}
          value={loginId}
          onChange={(e) => {
            setLoginId(e.target.value);
            setBadCredentials(false);
          }}
          hint="Like SRV-0042. Platform admins use their email."
          error={badCredentials ? ' ' : undefined}
          required
        />
        <PasswordField
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setBadCredentials(false);
          }}
          error={badCredentials ? ' ' : undefined}
          inputRef={passwordRef}
          required
        />
        {error && (
          <p className="form-error" role="alert">
            <IconAlert size={18} />
            <span>{error}</span>
          </p>
        )}
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy || done || !loginId.trim() || !password}>
          <BusyLabel busy={busy} done={done}>
            Sign in
          </BusyLabel>
        </button>
        {unlocking && (
          <p className="small muted unlock-status" role="status" aria-live="polite">
            Unlocking your data…
          </p>
        )}
      </form>
      <details className="demo">
        <summary className="demo__summary">Exploring the demo?</summary>
        <div className="demo__body">
          <p className="small ink-2">Tap an account to fill in its member ID. Every demo password is <code className="mono">nestly-demo</code>.</p>
          <div className="demo__chips">
            {DEMO_ACCOUNTS.map((a) => (
              <button key={a.id} type="button" className="demo__chip" onClick={() => fillDemo(a.id)}>
                <span className="mono">{a.id}</span>
                <span className="demo__role">{a.role}</span>
              </button>
            ))}
          </div>
          <p className="tiny muted">Each demo account is claimed by the first device that signs in to it. If one says it is waiting for approval, try another.</p>
        </div>
      </details>
      <DeviceNote>
        Each account is locked to one device. The first phone you sign in on is remembered; a new phone, another browser or
        cleared browser data needs your PG manager’s approval.
      </DeviceNote>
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
