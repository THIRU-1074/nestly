// An accessible dialog built on <dialog>: focus is trapped by the browser, Escape closes it,
// and focus returns to the opener afterwards. On close it plays an exit animation first (a
// fade and scale on desktop, a slide down for the phone bottom sheet) and only then calls
// dialog.close(), keeping the last content on screen while it leaves.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DUR, prefersReducedMotion } from '../lib/motion';
import { BusyLabel } from './Bits';
import { IconClose } from './Icons';

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // `shown` stays true through the exit animation; `closing` is that window.
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  const closing = !open && shown;
  const openRef = useRef(open);
  openRef.current = open;
  // While closing, keep painting what was there (callers often clear the data on close).
  const last = useRef({ title, children, footer });
  if (open) last.current = { title, children, footer };
  const view = last.current;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open) {
      if (!d.open) d.showModal();
      return;
    }
    if (!d.open) {
      setShown(false);
      return;
    }
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      d.close();
      setShown(false);
    };
    if (prefersReducedMotion()) {
      finish();
      return;
    }
    const onEnd = (e: AnimationEvent) => {
      // Ignore the backdrop's own animation and anything bubbling up from the content.
      if (e.target === d && !e.pseudoElement) finish();
    };
    d.addEventListener('animationend', onEnd);
    // Safety net in case animationend never arrives (for example a hidden tab).
    const timer = window.setTimeout(finish, DUR.base + 120);
    return () => {
      d.removeEventListener('animationend', onEnd);
      window.clearTimeout(timer);
    };
  }, [open]);

  // Callers that unmount the modal while it is open (`{x && <Modal open />}`) skip the exit
  // animation; still close the dialog first so the browser hands focus back to the opener.
  useLayoutEffect(() => {
    const d = ref.current;
    return () => {
      if (d?.open) d.close();
    };
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onCancel = (e: Event) => {
      e.preventDefault();
      if (openRef.current) onClose();
    };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, [onClose]);

  return (
    <dialog
      ref={ref}
      className={`modal ${wide ? 'modal--wide' : ''} ${closing ? 'is-closing' : ''}`}
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === ref.current && openRef.current) onClose();
      }}
    >
      {shown && (
        <div className="modal__inner">
          <header className="modal__head">
            <h2 id={titleId} className="modal__title">
              {view.title}
            </h2>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close" disabled={closing}>
              <IconClose />
            </button>
          </header>
          <div className="modal__body">{view.children}</div>
          {view.footer && <footer className="modal__foot">{view.footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

/** A yes/no confirmation built on Modal. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger,
  busy,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={`btn ${danger ? 'btn--danger' : 'btn--primary'}`} onClick={onConfirm} disabled={busy}>
            <BusyLabel busy={!!busy}>{confirmLabel}</BusyLabel>
          </button>
        </>
      }
    >
      <div className="prose">{message}</div>
    </Modal>
  );
}
