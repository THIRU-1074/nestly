// The PG recovery code, shown exactly once: copy it, download it as a .txt, and confirm it is saved
// before moving on. Nestly cannot show it again or reset it for you.
import { useId, useState } from 'react';
import { CopyButton } from './Bits';
import { IconUpload } from './Icons';

function download(code: string, pgName: string) {
  const text = [
    `Nestly recovery code for ${pgName}`,
    '',
    code,
    '',
    'Keep this somewhere safe and offline (a password manager, or printed and locked away).',
    'It restores access to your PG’s encrypted data (residents’ private details, payment proofs) if',
    'every owner and manager loses their key. Nestly does not have a copy and cannot reset it.',
    `Saved on ${new Date().toISOString().slice(0, 10)}.`,
    '',
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `nestly-recovery-code-${pgName.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function RecoveryCodePanel({
  code,
  pgName,
  continueLabel,
  onContinue,
}: {
  code: string;
  pgName: string;
  continueLabel: string;
  onContinue: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const id = useId();
  return (
    <div className="stack">
      <div className="recovery-code">
        <p className="login-code__label">Your PG’s recovery code</p>
        <p className="recovery-code__value" aria-describedby={`${id}-why`}>
          {code}
        </p>
        <div className="recovery-code__actions">
          <CopyButton text={code} label="Copy code" />
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => download(code, pgName)}>
            <IconUpload size={16} /> Download .txt
          </button>
        </div>
      </div>
      <p id={`${id}-why`} className="small ink-2">
        Residents’ private details and payment proofs are encrypted with a key that only your PG’s owners and managers hold, not
        Nestly. If every one of you loses access, this code is the only way back in. We cannot show it again or reset it.
      </p>
      <label className="check-row">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I have saved this recovery code somewhere safe.</span>
      </label>
      <button type="button" className="btn btn--primary btn--lg btn--block" disabled={!saved} onClick={onContinue}>
        {continueLabel}
      </button>
    </div>
  );
}
