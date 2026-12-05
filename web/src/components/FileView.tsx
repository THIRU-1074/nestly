// Files (complaint photos, rent proofs) are not public: they are fetched with the bearer token
// and shown through object URLs, which the CSP allows (img-src blob:).
import { useEffect, useState, type ReactNode } from 'react';
import { filesApi } from '../api/files';
import { IconImage, IconUpload } from './Icons';
import { LockBadge } from './Lock';
import { Modal } from './Modal';
import { ErrorState, Loading, Spinner } from './States';

/** An <img> for a private file id. */
export function AuthImage({ fileId, alt, className }: { fileId: number; alt: string; className?: string }) {
  const [url, setUrl] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    let objectUrl: string | undefined;
    setUrl(undefined);
    setFailed(false);
    filesApi
      .fetch(fileId, ctrl.signal)
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => {
      ctrl.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fileId]);

  if (failed) {
    return (
      <div className={`file-missing ${className ?? ''}`}>
        <IconImage /> Could not load the file
      </div>
    );
  }
  if (!url) {
    return (
      <div className={`file-loading ${className ?? ''}`}>
        <Spinner label="Loading file" />
      </div>
    );
  }
  return <img src={url} alt={alt} className={className} />;
}

/**
 * A dialog showing one encrypted file (a bill photo, a receipt): the ciphertext is fetched,
 * decrypted in the browser and shown from an object URL. Images inline, PDFs via a new-tab link
 * (the CSP does not allow framing blob PDFs).
 */
export function FileModal({ fileId, title, alt, children, onClose }: { fileId: number; title: string; alt: string; children?: ReactNode; onClose: () => void }) {
  const [file, setFile] = useState<{ url: string; type: string }>();
  const [error, setError] = useState<unknown>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    let url: string | undefined;
    setFile(undefined);
    setError(undefined);
    filesApi
      .fetch(fileId, ctrl.signal)
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setFile({ url, type: blob.type });
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setError(e);
      });
    return () => {
      ctrl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [fileId, tick]);

  return (
    <Modal open wide title={title} onClose={onClose}>
      <div className="proof">
        <div className="proof__view">
          {error ? (
            <ErrorState error={error} onRetry={() => setTick((t) => t + 1)} title="Could not open the file" />
          ) : !file ? (
            <Loading rows={1} label="Decrypting file" />
          ) : file.type === 'application/pdf' ? (
            <div className="state">
              <p className="state__title">This file is a PDF</p>
              <a className="btn btn--primary" href={file.url} target="_blank" rel="noopener">
                <IconUpload size={16} /> Open PDF in a new tab
              </a>
            </div>
          ) : (
            <a href={file.url} target="_blank" rel="noopener" title="Open full size">
              <img src={file.url} alt={alt} className="proof__img" />
            </a>
          )}
        </div>
        <div className="proof__facts stack-sm">
          <LockBadge text="End-to-end encrypted" />
          {children}
        </div>
      </div>
    </Modal>
  );
}

/**
 * Fetches a private file and opens it in a new tab (PDFs cannot be framed under this CSP).
 * The tab is opened synchronously so popup blockers allow it, then pointed at the blob URL.
 */
export async function openFileInNewTab(fileId: number): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const blob = await filesApi.fetch(fileId);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
