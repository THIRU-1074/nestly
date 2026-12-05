import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { membersApi } from '../../api/members';
import type { MemberPii, SealedPii } from '../../api/types';
import { useAuth, useMe } from '../../auth/AuthContext';
import { Avatar, Card, CopyButton, PageHeader } from '../../components/Bits';
import { TextField } from '../../components/Field';
import { IconLock, IconLogout, IconPhone } from '../../components/Icons';
import { LockBadge } from '../../components/Lock';
import { AsyncView, Loading } from '../../components/States';
import { usePii, useVault } from '../../crypto/hooks';
import { vault } from '../../crypto/vault';
import { useAction } from '../../hooks/useAction';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { formatDate, money } from '../../lib/format';
import { ROLE_LABEL } from '../../lib/roles';
import { PasswordForm } from './PasswordForm';

function DisplayNameForm() {
  const me = useMe();
  const { setMe } = useAuth();
  const [name, setName] = useState(me.displayName);
  const { busy, run } = useAction();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed === me.displayName) return;
    const updated = await run(() => membersApi.updateProfile(trimmed), 'Display name updated');
    if (updated) setMe(updated);
  };

  return (
    <form className="input-group" onSubmit={submit}>
      <TextField
        label="Display name"
        className="grow"
        maxLength={40}
        value={name}
        onChange={(e) => setName(e.target.value)}
        hint="Shown to other residents in chat, tournaments and bookings."
      />
      <button type="submit" className="btn btn--primary profile-save" disabled={busy || !name.trim() || name.trim() === me.displayName}>
        Save
      </button>
    </form>
  );
}

function mask(value: string): string {
  if (value.length <= 4) return value;
  return `${'•'.repeat(Math.min(8, value.length - 4))}${value.slice(-4)}`;
}

/** Your own private details: decrypted here with your key (or shown as pending). */
function MyPii({ sealed }: { sealed: SealedPii | null }) {
  const view = usePii(sealed);
  if (view.state === 'loading') return <Loading rows={2} label="Decrypting your details" />;
  if (view.state === 'none') return <p className="muted">No private details were added for you.</p>;
  if (view.state === 'locked') {
    const mine = sealed?.wraps.some((w) => w.to === vault.snapshot().memberKeyId);
    return (
      <p className="pii-locked">
        <IconLock size={16} />
        {mine
          ? view.message
          : 'Your details are encrypted for your PG’s owner and managers. They will show here once an owner or manager next opens Nestly.'}
      </p>
    );
  }
  return <PiiList pii={view.pii} />;
}

function PiiList({ pii }: { pii: MemberPii }) {
  const [reveal, setReveal] = useState(false);
  const dash = <span className="muted">Not added</span>;
  return (
    <dl className="kv">
      <dt>Phone</dt>
      <dd>{pii.phone || dash}</dd>
      <dt>Email</dt>
      <dd>{pii.email || dash}</dd>
      <dt>Home address</dt>
      <dd className="pre-line">{pii.homeAddress || dash}</dd>
      <dt>Emergency contact</dt>
      <dd>{pii.emergencyContact || dash}</dd>
      <dt>ID proof</dt>
      <dd>
        {pii.idProofNumber ? (
          <span className="row">
            <span>
              {pii.idProofType && `${pii.idProofType} · `}
              <span className="mono">{reveal ? pii.idProofNumber : mask(pii.idProofNumber)}</span>
            </span>
            <button type="button" className="link-btn small" onClick={() => setReveal((r) => !r)} aria-pressed={reveal}>
              {reveal ? 'Hide' : 'Show'}
            </button>
          </span>
        ) : (
          dash
        )}
      </dd>
    </dl>
  );
}

export default function ProfilePage() {
  useTitle('Profile');
  const me = useMe();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const { version } = useVault();
  // Refetched when keys change (e.g. this browser just unlocked), since the wraps may be new too.
  const profile = useAsync(() => membersApi.profile(), [version]);

  const logout = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="stack-lg">
      <PageHeader title="Profile" />

      <section className="profile-hero">
        <Avatar name={me.displayName} size={64} />
        <div className="grow">
          <p className="profile-hero__name">{me.displayName}</p>
          <p className="small muted">
            {me.fullName} · {ROLE_LABEL[me.role]}
            {me.room && ` · Room ${me.room}`}
          </p>
        </div>
        <div className="profile-hero__code">
          <span className="tiny muted">Member ID</span>
          <span className="mono strong profile-hero__code-value">{me.memberCode}</span>
          <CopyButton text={me.memberCode} label="Copy ID" />
        </div>
      </section>

      <div className="grid-2">
        <Card title="How others see you">
          <DisplayNameForm />
        </Card>

        <Card title="This device">
          <div className="stack-sm">
            <p className="row">
              <IconPhone size={18} /> <strong>{me.deviceLabel ?? 'This browser'}</strong>
            </p>
            <p className="small ink-2">
              Your account is locked to this device. A new phone, another browser, or clearing this browser’s data counts as a new
              device and needs your {me.role === 'PG_OWNER' ? 'Nestly platform admin' : me.role === 'PG_MANAGER' ? 'PG owner' : 'PG manager'}’s approval.
            </p>
          </div>
        </Card>
      </div>

      <Card
        title={
          <>
            Your details <LockBadge text="Encrypted" />
          </>
        }
      >
        <AsyncView state={profile} rows={2}>
          {(p) => (
            <div className="stack">
              <MyPii sealed={p.pii} />
              <dl className="kv">
                {p.joinedOn && (
                  <>
                    <dt>Joined</dt>
                    <dd>{formatDate(p.joinedOn)}</dd>
                  </>
                )}
                {p.monthlyRent > 0 && (
                  <>
                    <dt>Monthly rent</dt>
                    <dd>{money(p.monthlyRent)}</dd>
                  </>
                )}
              </dl>
              <p className="small muted">
                Only you and your PG’s owner and managers can read these: they are encrypted in the browser, and Nestly’s servers
                store only ciphertext. To change them, ask your PG manager.
              </p>
            </div>
          )}
        </AsyncView>
      </Card>

      <PasswordForm />

      <button type="button" className="btn btn--danger-ghost btn--block" onClick={() => void logout()}>
        <IconLogout size={18} /> Sign out
      </button>
    </div>
  );
}
