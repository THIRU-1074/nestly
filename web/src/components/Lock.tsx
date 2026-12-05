// End-to-end encryption in the UI: a small lock badge on encrypted fields and files, the banner
// that unlocks a locked key or explains a pending grant, and the background key maintenance.
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMe } from '../auth/AuthContext';
import { useVault } from '../crypto/hooks';
import { runKeyMaintenance } from '../crypto/maintenance';
import { vault } from '../crypto/vault';
import { isAdmin } from '../lib/roles';
import { BusyLabel } from './Bits';
import { PasswordField } from './Field';
import { IconLock, IconRefresh } from './Icons';

/** A small lock: this value or file is end-to-end encrypted. */
export function LockBadge({ text }: { text?: string }) {
  return (
    <span className="lock-badge" title="End-to-end encrypted: only your PG's owner and managers, and the person it belongs to, can read it">
      <IconLock size={12} />
      {text ? <span>{text}</span> : <span className="visually-hidden">End-to-end encrypted</span>}
    </span>
  );
}

/** The manager-without-access state, in the words the product uses everywhere. */
export function WaitingForAccess({ compact }: { compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className={`notice notice--warn key-wait ${compact ? 'key-wait--compact' : ''}`} role="status">
      <IconLock size={18} />
      <div className="grow stack-sm">
        <p className="strong">Waiting for an owner or manager to open Nestly to finish setting up your access.</p>
        {!compact && (
          <p className="small">
            Private details and payment proofs are encrypted with your PG’s key. Another owner or manager’s browser hands it to you
            automatically the next time they open Nestly.
          </p>
        )}
      </div>
      <button
        type="button"
        className="btn btn--ghost btn--sm"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void vault.refresh().finally(() => setBusy(false));
        }}
      >
        <IconRefresh size={16} /> Check again
      </button>
    </div>
  );
}

function UnlockForm({ create }: { create: boolean }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(undefined);
    try {
      if (create) await vault.createKeyWithPassword(password);
      else await vault.unlockWithPassword(password);
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="key-unlock" onSubmit={submit} noValidate>
      <PasswordField
        label="Your password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        error={error}
        className="grow"
      />
      <button type="submit" className="btn btn--primary" disabled={busy || !password}>
        <BusyLabel busy={busy}>{busy ? 'Unlocking your data…' : 'Unlock'}</BusyLabel>
      </button>
    </form>
  );
}

/**
 * Shown at the top of every signed-in page when encrypted data cannot be read on this device yet:
 * the key is locked (enter your password), the member has no key yet, or an admin is waiting for
 * PG-key access. Owners of a PG without a key are pointed to Settings, Security.
 */
export function KeyBanner() {
  const me = useMe();
  const v = useVault();
  if (me.role === 'PLATFORM_ADMIN' || v.status === 'off' || v.status === 'loading') return null;
  if (v.status === 'locked' || v.status === 'no-key') {
    return (
      <section className="notice key-banner" aria-label="Unlock encrypted data">
        <IconLock size={18} />
        <div className="grow stack-sm">
          <p className="strong">{v.status === 'locked' ? 'Your encrypted data is locked on this device' : 'Set up encryption for your account'}</p>
          <p className="small">
            {v.status === 'locked'
              ? 'Private details, payment proofs and direct messages are encrypted with a key only your password opens. Enter it once on this device.'
              : 'Your password protects a key that encrypts your private details and direct messages. Enter it to create that key.'}
          </p>
          <UnlockForm create={v.status === 'no-key'} />
        </div>
      </section>
    );
  }
  if (isAdmin(me.role) && v.pg === 'waiting') return <WaitingForAccess compact />;
  if (me.role === 'PG_OWNER' && v.pg === 'no-key') {
    return (
      <div className="notice notice--warn" role="status">
        <IconLock size={18} />
        <p className="grow">
          Your PG has no encryption key yet, so private details cannot be stored. <Link to="/manage/security">Set it up in Security</Link>.
        </p>
      </div>
    );
  }
  return null;
}

/**
 * Runs key maintenance once the key is ready (after sign-in or a reload), then every few minutes;
 * while an admin waits for a grant, re-checks access every 20 seconds.
 */
export function KeyMaintenance() {
  const { status, pg } = useVault();
  useEffect(() => {
    if (status !== 'ready') return;
    void runKeyMaintenance();
    const timer = window.setInterval(() => void runKeyMaintenance(), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [status, pg]);
  useEffect(() => {
    if (status !== 'ready' || pg !== 'waiting') return;
    const timer = window.setInterval(() => void vault.refresh(), 20_000);
    return () => window.clearInterval(timer);
  }, [status, pg]);
  return null;
}
