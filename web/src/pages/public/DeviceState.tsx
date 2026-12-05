// Full-page states for device binding: waiting for approval, or rejected.
import { Link } from 'react-router-dom';
import { IconAlert, IconPhone, IconRefresh } from '../../components/Icons';
import { deviceLabel } from '../../device';

export type DeviceProblem = { kind: 'pending' | 'rejected'; detail?: string };

export function DeviceState({
  problem,
  onRetry,
  onBack,
  busy,
}: {
  problem: DeviceProblem;
  onRetry: () => void;
  onBack: () => void;
  busy?: boolean;
}) {
  const label = deviceLabel();
  const pending = problem.kind === 'pending';
  return (
    <main className="fullpage public-theme">
      <div className="fullpage__card" role="status" aria-live="polite">
        <span className={`fullpage__icon ${pending ? 'fullpage__icon--waiting' : 'fullpage__icon--bad'}`} aria-hidden="true">
          {pending ? <IconPhone size={40} /> : <IconAlert size={40} />}
        </span>
        <h1 className="fullpage__title">{pending ? 'This device is waiting for approval' : 'This device was not approved'}</h1>
        {pending ? (
          <p className="ink-2">
            Ask your PG manager (or owner) to approve <span className="fullpage__label">‘{label}’</span> in Nestly. Once they do,
            tap Try again.
          </p>
        ) : (
          <p className="ink-2">
            Your PG manager rejected the request for <span className="fullpage__label">‘{label}’</span>. If this is your phone,
            talk to them and ask them to reset your device, then sign in again.
          </p>
        )}
        {/* The server names the right approver; it differs for owners (platform admin) and managers (owner). */}
        {problem.detail && !problem.detail.includes('PG manager or owner') && <p className="strong">{problem.detail}</p>}
        <div className="notice">
          <IconPhone size={18} />
          <p>
            Each Nestly account works on one device at a time. A new phone, a different browser, private browsing or clearing
            browser data all count as a new device.
          </p>
        </div>
        <div className="row" style={{ justifyContent: 'center' }}>
          <button type="button" className="btn btn--primary btn--lg" onClick={onRetry} disabled={busy}>
            <IconRefresh size={18} /> {busy ? 'Checking…' : 'Try again'}
          </button>
          <button type="button" className="btn btn--ghost btn--lg" onClick={onBack}>
            Use another account
          </button>
        </div>
        <Link to="/join" className="small">
          Have a new invite code? Activate it here
        </Link>
      </div>
    </main>
  );
}
