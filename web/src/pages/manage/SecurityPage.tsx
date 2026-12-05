// Settings, Security: the PG's end-to-end encryption. Key status, who holds the PG key, pending
// grants, recovery (restore with the recovery code, or generate a new one), and plain words about
// what is and is not encrypted, and the limits.
import { useEffect, useState, type FormEvent } from 'react';
import { keysApi } from '../../api/keys';
import { useMe } from '../../auth/AuthContext';
import { BusyLabel, Card, Chip, MemberName, PageHeader } from '../../components/Bits';
import { TextField } from '../../components/Field';
import { IconCheck, IconClose, IconLock, IconRefresh } from '../../components/Icons';
import { LockBadge, WaitingForAccess } from '../../components/Lock';
import { ConfirmDialog, Modal } from '../../components/Modal';
import { RecoveryCodePanel } from '../../components/RecoveryCode';
import { AsyncView } from '../../components/States';
import { useToast } from '../../components/Toasts';
import { restoreWithRecoveryCode, rotateRecoveryCode, setUpPgKey } from '../../crypto/account';
import { useVault } from '../../crypto/hooks';
import { runKeyMaintenance } from '../../crypto/maintenance';
import { looksLikeRecoveryCode } from '../../crypto/recovery';
import { useAsync } from '../../hooks/useAsync';
import { useTitle } from '../../hooks/useTitle';
import { formatDateTime } from '../../lib/format';

const ACCESS: Record<'GRANTED' | 'PENDING' | 'NO_KEY', { label: string; tone: 'good' | 'warn' | 'neutral' }> = {
  GRANTED: { label: 'Has access', tone: 'good' },
  PENDING: { label: 'Waiting for a grant', tone: 'warn' },
  NO_KEY: { label: 'Not signed in yet', tone: 'neutral' },
};

/** A key id as a short, readable fingerprint ("3f2a 9c01 …"). */
function Fingerprint({ id }: { id: string | null }) {
  if (!id) return <span className="key-id">—</span>;
  return <span className="key-id">{(id.slice(0, 16).match(/.{4}/g) ?? []).join(' ')}</span>;
}

function RestoreForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!looksLikeRecoveryCode(code)) {
      setError('A recovery code has 28 letters and digits, in 7 groups of 4.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await restoreWithRecoveryCode(code, me.id);
      setCode('');
      toast.show('Access restored. You hold your PG’s key again.', 'success');
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={submit} noValidate>
      <TextField
        label="Recovery code"
        className="mono"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        error={error}
        hint="Case and dashes do not matter."
      />
      <div className="row">
        <button type="submit" className="btn btn--primary" disabled={busy || !code.trim()}>
          <BusyLabel busy={busy}>{busy ? 'Unlocking your data…' : 'Restore access'}</BusyLabel>
        </button>
      </div>
    </form>
  );
}

export default function SecurityPage() {
  useTitle('Security');
  const me = useMe();
  const toast = useToast();
  const v = useVault();
  const isOwner = me.role === 'PG_OWNER';
  const overview = useAsync(() => keysApi.overview(), [v.version, v.pg]);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [maintaining, setMaintaining] = useState(false);

  useEffect(() => {
    void runKeyMaintenance();
  }, []);

  const rotate = async () => {
    setBusy(true);
    try {
      setNewCode(await rotateRecoveryCode());
      setConfirmRotate(false);
      overview.reload();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const setUp = async () => {
    setBusy(true);
    try {
      setNewCode(await setUpPgKey());
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const maintain = async () => {
    setMaintaining(true);
    const fixed = await runKeyMaintenance();
    setMaintaining(false);
    toast.show(fixed > 0 ? `Done: ${fixed} key${fixed === 1 ? '' : 's'} handed over.` : 'Nothing is waiting.', 'success');
    overview.reload();
  };

  return (
    <div className="stack-lg">
      <PageHeader title="Security" subtitle="End-to-end encryption of your residents’ private data." back="/manage/settings" />

      <Card title="Your access">
        <div className="stack">
          <dl className="kv">
            <dt>Your key</dt>
            <dd>
              {v.status === 'ready' ? (
                <Chip tone="good">Unlocked on this device</Chip>
              ) : v.status === 'locked' ? (
                <Chip tone="warn">Locked: enter your password above</Chip>
              ) : (
                <Chip>Not set up</Chip>
              )}{' '}
              <Fingerprint id={v.memberKeyId} />
            </dd>
            <dt>PG key</dt>
            <dd>
              {v.pg === 'ready' ? (
                <Chip tone="good">You hold it</Chip>
              ) : v.pg === 'waiting' ? (
                <Chip tone="warn">Not granted to you yet</Chip>
              ) : (
                <Chip tone="bad">Not set up</Chip>
              )}{' '}
              <Fingerprint id={v.pgKeyId} />
            </dd>
          </dl>
          {v.pg === 'waiting' && v.status === 'ready' && <WaitingForAccess />}
          {v.pg === 'no-key' && isOwner && (
            <div className="notice notice--warn">
              <IconLock size={18} />
              <div className="grow stack-sm">
                <p>Your PG was created before encryption. Create its key now; you will get a recovery code to keep safe.</p>
                <div>
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => void setUp()} disabled={busy || v.status !== 'ready'}>
                    <BusyLabel busy={busy}>Set up encryption</BusyLabel>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </Card>

      <Card
        title="Owners and managers"
        actions={
          v.pg === 'ready' && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void maintain()} disabled={maintaining}>
              <IconRefresh size={16} /> <BusyLabel busy={maintaining}>Hand over pending keys</BusyLabel>
            </button>
          )
        }
      >
        <AsyncView state={overview} rows={3}>
          {(o) => (
            <div className="stack">
              <ul className="list">
                {o.admins.map((a) => (
                  <li key={a.member.id} className="list__item row--between">
                    <span className="stack-sm">
                      <MemberName member={a.member} showRoom={false} />
                      <Fingerprint id={a.keyId} />
                    </span>
                    <Chip tone={ACCESS[a.access].tone}>{ACCESS[a.access].label}</Chip>
                  </li>
                ))}
              </ul>
              <p className="small muted">
                A new manager gets the PG key automatically, from the browser of any owner or manager who holds it, the next time
                one of them opens Nestly. Deactivating a manager or changing their role removes their access.
              </p>
              <p className="small muted">
                Private details on file: {o.piiRecords}.
                {o.piiAwaitingMember > 0
                  ? ` ${o.piiAwaitingMember} still need to be shared with the member’s own key (done automatically).`
                  : ' Every member who has joined can read their own.'}
              </p>
            </div>
          )}
        </AsyncView>
      </Card>

      {isOwner && v.pg !== 'no-key' && (
        <Card title="Recovery">
          <div className="stack">
            <p className="small ink-2">
              Your recovery code is the backup of the PG key. Nestly does not have it.
              {overview.data?.recoveryAt && <> Current code set {formatDateTime(overview.data.recoveryAt)}.</>}
            </p>
            <h3 className="section-title">Restore access with recovery code</h3>
            <p className="small muted">If you lost access (for example after a reset), type the code you saved when you created the PG.</p>
            <RestoreForm onDone={() => overview.reload()} />
            <h3 className="section-title">Generate a new recovery code</h3>
            <p className="small muted">The old code stops working at once. Needs the PG key unlocked on this device.</p>
            <div>
              <button type="button" className="btn btn--soft btn--sm" disabled={v.pg !== 'ready'} onClick={() => setConfirmRotate(true)}>
                Generate a new recovery code
              </button>
            </div>
          </div>
        </Card>
      )}

      <Card
        title={
          <>
            What is encrypted <LockBadge text="End-to-end" />
          </>
        }
      >
        <div className="grid-2">
          <div className="stack-sm">
            <p className="strong">Only your owners, managers and the person it belongs to can read:</p>
            <ul className="security-list security-list--yes">
              {[
                'Phone numbers, emails, home addresses and emergency contacts',
                'ID proof type and number',
                'Payment proofs, complaint photos and bill files',
                'Direct messages between two people',
              ].map((t) => (
                <li key={t}>
                  <IconCheck size={16} /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="stack-sm">
            <p className="strong">Not encrypted, so Nestly can run the PG for you:</p>
            <ul className="security-list security-list--no">
              {[
                'Names, display names and member IDs; rooms and beds',
                'Rent amounts, dates, statuses and UTR numbers',
                'Meals, the menu, polls and feedback',
                'Complaint titles, text and comments',
                'Expenses, bills and inventory figures',
                '#general and #announcements (PG-wide chat)',
              ].map((t) => (
                <li key={t}>
                  <IconClose size={16} /> {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>

      <Card title="Honest limits">
        <ul className="security-list">
          <li>
            <IconLock size={16} /> This protects your data against anyone reading Nestly’s database, server logs or hosting settings,
            including the people who run Nestly. It does not protect against a tampered app: whoever hosts the app could in principle
            ship altered code that copies data in your browser, or add a fake manager to the database for your browser to grant
            access to. Check the list above for managers you do not recognise.
          </li>
          <li>
            <IconLock size={16} /> Your password locks your key. Someone with a copy of the database could try to guess weak
            passwords offline, which is why new passwords need at least 10 characters. The server also sees your password when you
            sign in (to check it); it never stores or logs it.
          </li>
          <li>
            <IconLock size={16} /> Removing a manager stops new access, but does not re-encrypt what they could already read, and
            the PG key itself is not changed.
          </li>
          <li>
            <IconLock size={16} /> If every owner and manager loses access and the recovery code is lost too, the encrypted data
            cannot be recovered by anyone, including Nestly.
          </li>
        </ul>
      </Card>

      <ConfirmDialog
        open={confirmRotate}
        title="Generate a new recovery code?"
        message={<p>Your current recovery code will stop working. You will see the new one once; save it before closing.</p>}
        confirmLabel="Generate new code"
        busy={busy}
        onConfirm={() => void rotate()}
        onClose={() => setConfirmRotate(false)}
      />
      <Modal open={newCode !== null} title="Your new recovery code" onClose={() => undefined}>
        {newCode && (
          <RecoveryCodePanel code={newCode} pgName={me.pg?.name ?? 'your PG'} continueLabel="Done" onContinue={() => setNewCode(null)} />
        )}
      </Modal>
    </div>
  );
}
