// Files (complaint photos, rent proofs) are not public: they are fetched with the bearer token
// and shown through object URLs, which the CSP allows (img-src blob:).
import { useEffect, useState } from 'react';
import { filesApi } from '../api/files';
import { IconImage } from './Icons';
import { Spinner } from './States';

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
