import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Me } from '../../api/types';
import { useAuth, type AuthStage } from '../../auth/AuthContext';
import { BusyLabel, CopyButton } from '../../components/Bits';
import { PasswordField, TextField } from '../../components/Field';
import { IconAlert, IconCheckDraw } from '../../components/Icons';
import { LockBadge } from '../../components/Lock';
import { RecoveryCodePanel } from '../../components/RecoveryCode';
import { MIN_PASSWORD, PASSWORD_HINT } from '../../lib/password';
import { useTitle } from '../../hooks/useTitle';
import { fieldErrorsOf } from './deviceError';
import { PublicShell } from './PublicShell';

interface Form {
  pgName: string;
  pgCode: string;
  ownerName: string;
  ownerPhone: string;
  ownerEmail: string;
  password: string;
}

const EMPTY: Form = { pgName: '', pgCode: '', ownerName: '', ownerPhone: '', ownerEmail: '', password: '' };

function validate(f: Form): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.pgName.trim()) e.pgName = 'Enter your PG’s name';
  if (!/^[A-Z]{2,5}$/.test(f.pgCode)) e.pgCode = 'Use 2 to 5 capital letters, like SRV';
  if (!f.ownerName.trim()) e.ownerName = 'Enter your name';
  if (!/^[+0-9 ]{8,16}$/.test(f.ownerPhone.trim())) e.ownerPhone = 'Enter a phone number, like +91 98765 43210';
  if (f.ownerEmail && !/^\S+@\S+\.\S+$/.test(f.ownerEmail)) e.ownerEmail = 'Enter a valid email or leave it blank';
  if (f.password.length < MIN_PASSWORD) e.password = `Use at least ${MIN_PASSWORD} characters`;
  return e;
}

const STAGE_LABEL: Record<AuthStage, string> = {
  securing: 'Creating your encryption keys…',
  device: 'Registering this device…',
  unlocking: 'Unlocking your data…',
};

export default function SignupPage() {
  useTitle('Start your PG on Nestly');
  const { signup } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<AuthStage | null>(null);
  const [created, setCreated] = useState<{ me: Me; recoveryCode: string } | null>(null);
  const [codeSaved, setCodeSaved] = useState(false);

  const set = (k: keyof Form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: k === 'pgCode' ? e.target.value.toUpperCase().replace(/[^A-Z]/g, '') : e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const local = validate(form);
    setErrors(local);
    setError(undefined);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const out = await signup(
        {
          pgName: form.pgName.trim(),
          pgCode: form.pgCode,
          ownerName: form.ownerName.trim(),
          phone: form.ownerPhone.trim(),
          email: form.ownerEmail.trim(),
          password: form.password,
        },
        setStage,
      );
      setCreated(out);
    } catch (err) {
      setErrors(fieldErrorsOf(err));
      setError(err instanceof Error ? err.message : 'Could not create the PG');
    } finally {
      setBusy(false);
      setStage(null);
    }
  };

  if (created) {
    const code = created.me.memberCode || `${form.pgCode}-0001`;
    const pgName = created.me.pg?.name ?? form.pgName;
    return (
      <main className="fullpage public-theme">
        <div className="fullpage__card">
          <span className="fullpage__icon" aria-hidden="true">
            <IconCheckDraw size={40} />
          </span>
          <h1 className="fullpage__title">{pgName} is on Nestly</h1>
          {!codeSaved ? (
            <>
              <p className="ink-2">
                One more thing before you start: save your PG’s recovery code. It is shown only now.
              </p>
              <RecoveryCodePanel code={created.recoveryCode} pgName={pgName} continueLabel="Continue" onContinue={() => setCodeSaved(true)} />
            </>
          ) : (
            <>
              <div className="login-code">
                <p className="login-code__label">Your login ID is</p>
                <p className="login-code__value mono">{code}</p>
                <CopyButton text={code} label="Copy login ID" />
              </div>
              <p className="ink-2">
                Write it down: you sign in with this ID and your password. Your residents get IDs like {form.pgCode}-0002 when you
                add them.
              </p>
              <button type="button" className="btn btn--primary btn--lg btn--block" onClick={() => navigate('/', { replace: true })}>
                Go to my PG
              </button>
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <PublicShell entrance>
      <div>
        <h1>Start your PG on Nestly</h1>
        <p className="muted">Set up your PG in a minute. You become its owner and can add managers, kitchen staff and residents.</p>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TextField label="PG name" value={form.pgName} onChange={set('pgName')} maxLength={80} placeholder="Sunrise Residency" error={errors.pgName} required />
        <TextField
          label="PG code"
          value={form.pgCode}
          onChange={set('pgCode')}
          maxLength={5}
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="SRV"
          hint="2 to 5 capital letters. Member IDs start with it, like SRV-0042."
          error={errors.pgCode}
          required
        />
        <TextField label="Your name" autoComplete="name" value={form.ownerName} onChange={set('ownerName')} maxLength={80} error={errors.ownerName} required />
        <div className="form-row">
          <TextField label="Phone" type="tel" autoComplete="tel" value={form.ownerPhone} onChange={set('ownerPhone')} placeholder="+91 98765 43210" error={errors.ownerPhone} required />
          <TextField label="Email (optional)" type="email" autoComplete="email" value={form.ownerEmail} onChange={set('ownerEmail')} error={errors.ownerEmail} />
        </div>
        <p className="small muted row row--nowrap">
          <LockBadge text="Encrypted" /> Your phone and email are encrypted in this browser. Nestly’s servers never see them.
        </p>
        <PasswordField
          label="Password"
          autoComplete="new-password"
          value={form.password}
          onChange={set('password')}
          hint={PASSWORD_HINT}
          error={errors.password}
          required
        />
        {error && (
          <p className="form-error" role="alert">
            <IconAlert size={18} />
            <span>{error}</span>
          </p>
        )}
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
          <BusyLabel busy={busy}>Create my PG</BusyLabel>
        </button>
        {stage && (
          <p className="small muted" role="status" aria-live="polite">
            {STAGE_LABEL[stage]}
          </p>
        )}
      </form>
      <p className="public__alt">
        Already on Nestly? <Link to="/login">Sign in</Link>
      </p>
    </PublicShell>
  );
}
