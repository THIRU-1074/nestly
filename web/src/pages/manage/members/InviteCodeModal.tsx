// Shows a freshly issued invite code once, with copy and WhatsApp share. The server only
// stores a hash, so the code cannot be shown again after this dialog closes.
import { CopyButton } from '../../../components/Bits';
import { IconInfo, IconShare } from '../../../components/Icons';
import { Modal } from '../../../components/Modal';
import { whatsappLink } from '../../../lib/clipboard';

export interface InviteShown {
  code: string;
  name: string;
  memberCode: string;
  pgName: string;
}

export function inviteMessage(i: InviteShown, origin = window.location.origin): string {
  return (
    `Hi ${i.name}, welcome to ${i.pgName} on Nestly! ` +
    `Open ${origin}/join?code=${i.code} and use invite code ${i.code} to set your password. ` +
    `Your member ID is ${i.memberCode}.`
  );
}

export function InviteCodeModal({ shown, onClose }: { shown: InviteShown | null; onClose: () => void }) {
  return (
    <Modal
      open={shown !== null}
      title="Invite code"
      onClose={onClose}
      footer={
        <button type="button" className="btn btn--primary" onClick={onClose}>
          Done
        </button>
      }
    >
      {shown && (
        <div className="stack">
          <p className="ink-2">
            Give this one-time code to <strong>{shown.name}</strong> ({shown.memberCode}). They enter it on the join page
            with a new password, and the phone they use becomes their device.
          </p>
          <div className="copy-box">
            <p className="small strong muted">Invite code</p>
            <p className="copy-box__value" aria-label={`Invite code ${shown.code.split('').join(' ')}`}>
              {shown.code}
            </p>
            <div className="row" style={{ justifyContent: 'center' }}>
              <CopyButton text={shown.code} label="Copy code" />
              <a
                className="btn btn--sm btn--good"
                href={whatsappLink(inviteMessage(shown))}
                target="_blank"
                rel="noopener noreferrer"
              >
                <IconShare size={16} /> Share on WhatsApp
              </a>
            </div>
          </div>
          <div className="notice notice--warn">
            <IconInfo size={18} />
            <p>This code is shown only once and expires in 14 days. If it is lost, issue a new invite.</p>
          </div>
        </div>
      )}
    </Modal>
  );
}
