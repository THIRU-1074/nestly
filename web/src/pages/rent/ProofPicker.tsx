// File input for a photo or PDF. Images are compressed in the browser (<= 1600px, JPEG, < 1 MB)
// as soon as they are picked, so the user sees the final size before submitting.
import { useEffect, useId, useState } from 'react';
import { IconImage, IconUpload } from '../../components/Icons';
import { Spinner } from '../../components/States';
import { fileSize } from '../../lib/format';
import { prepareUpload } from '../../lib/image';

export interface PreparedFile {
  blob: Blob;
  name: string;
}

export function ProofPicker({
  label,
  hint,
  value,
  onChange,
  error,
  allowPdf = true,
}: {
  label: string;
  hint?: string;
  value: PreparedFile | null;
  onChange: (f: PreparedFile | null) => void;
  error?: string;
  allowPdf?: boolean;
}) {
  const id = useId();
  const [working, setWorking] = useState(false);
  const [localError, setLocalError] = useState<string>();
  const [preview, setPreview] = useState<string>();

  useEffect(() => {
    if (!value || value.blob.type === 'application/pdf') {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(value.blob);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);

  const pick = async (file: File | undefined) => {
    setLocalError(undefined);
    if (!file) {
      onChange(null);
      return;
    }
    if (!allowPdf && file.type === 'application/pdf') {
      setLocalError('Choose a photo (JPEG, PNG or WebP).');
      return;
    }
    setWorking(true);
    try {
      onChange(await prepareUpload(file));
    } catch (e) {
      onChange(null);
      setLocalError(e instanceof Error ? e.message : 'That file could not be used.');
    } finally {
      setWorking(false);
    }
  };

  const shownError = localError ?? error;

  return (
    <div className={`field ${shownError ? 'field--error' : ''}`}>
      <span className="field__label" id={`${id}-label`}>
        {label}
      </span>
      <label htmlFor={id} className="proof-drop">
        {working ? (
          <>
            <Spinner label="Compressing" /> Compressing…
          </>
        ) : value ? (
          <span className="proof-drop__chosen">
            {preview ? <img src={preview} alt="" className="proof-drop__thumb" /> : <IconImage size={28} />}
            <span className="grow">
              <span className="strong truncate" style={{ display: 'block' }}>
                {value.name}
              </span>
              <span className="small muted">{fileSize(value.blob.size)} · tap to change</span>
            </span>
          </span>
        ) : (
          <>
            <IconUpload size={22} />
            <span>
              <span className="strong">Choose a {allowPdf ? 'photo or PDF' : 'photo'}</span>
              <span className="small muted" style={{ display: 'block' }}>
                Photos are shrunk to under 1 MB on your phone before upload.
              </span>
            </span>
          </>
        )}
      </label>
      <input
        id={id}
        type="file"
        className="visually-hidden"
        accept={allowPdf ? 'image/*,application/pdf' : 'image/*'}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      {hint && (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      )}
      {shownError && <p className="field__error">{shownError}</p>}
      {value && (
        <button type="button" className="link-btn small" style={{ alignSelf: 'flex-start' }} onClick={() => onChange(null)}>
          Remove file
        </button>
      )}
    </div>
  );
}
