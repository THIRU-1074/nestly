// Room tags: tap a preset chip to toggle it, or type your own. The server normalises tags to
// UPPER_SNAKE ("attached bath" -> "ATTACHED_BATH"), so the same rule runs here to avoid duplicates.
import { useId, useState, type KeyboardEvent } from 'react';
import { ROOM_TAG_PRESETS } from '../../../api/types';
import { IconClose, IconPlus } from '../../../components/Icons';
import { enumLabel } from '../../../lib/format';

export const MAX_TAGS = 10;
export const MAX_TAG_LEN = 24;

/** The same normalisation the server applies. */
export function normalizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

export function tagLabel(tag: string): string {
  return enumLabel(tag);
}

export function TagEditor({ value, onChange, error }: { value: string[]; onChange: (tags: string[]) => void; error?: string }) {
  const id = useId();
  const [draft, setDraft] = useState('');
  const [localError, setLocalError] = useState<string>();
  const custom = value.filter((t) => !(ROOM_TAG_PRESETS as readonly string[]).includes(t));
  const full = value.length >= MAX_TAGS;

  const toggle = (tag: string) => {
    setLocalError(undefined);
    if (value.includes(tag)) onChange(value.filter((t) => t !== tag));
    else if (full) setLocalError(`At most ${MAX_TAGS} tags per room`);
    else onChange([...value, tag]);
  };

  const add = () => {
    const tag = normalizeTag(draft);
    if (!tag) return;
    if (tag.length > MAX_TAG_LEN) {
      setLocalError(`Keep each tag under ${MAX_TAG_LEN} letters`);
      return;
    }
    if (value.includes(tag)) {
      setDraft('');
      return;
    }
    if (full) {
      setLocalError(`At most ${MAX_TAGS} tags per room`);
      return;
    }
    setLocalError(undefined);
    onChange([...value, tag]);
    setDraft('');
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      add();
    }
  };

  const shown = localError ?? error;

  return (
    <fieldset className={`tag-editor ${shown ? 'field--error' : ''}`} aria-describedby={`${id}-hint`}>
      <legend className="field__label">Tags</legend>
      <div className="tag-chips" role="group" aria-label="Common tags">
        {ROOM_TAG_PRESETS.map((t) => {
          const on = value.includes(t);
          return (
            <button key={t} type="button" className={`tag-chip ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => toggle(t)}>
              {tagLabel(t)}
            </button>
          );
        })}
      </div>
      {custom.length > 0 && (
        <ul className="tag-chips" aria-label="Your own tags">
          {custom.map((t) => (
            <li key={t}>
              <span className="tag-chip is-on tag-chip--custom">
                {tagLabel(t)}
                <button type="button" className="tag-chip__x" onClick={() => toggle(t)} aria-label={`Remove tag ${tagLabel(t)}`}>
                  <IconClose size={14} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="input-group">
        <label htmlFor={`${id}-new`} className="visually-hidden">
          Add your own tag
        </label>
        <input
          id={`${id}-new`}
          className="input"
          value={draft}
          maxLength={40}
          placeholder="Add your own, like Near lift"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          disabled={full}
        />
        <button type="button" className="btn btn--soft" onClick={add} disabled={!normalizeTag(draft) || full}>
          <IconPlus size={16} /> Add
        </button>
      </div>
      <p id={`${id}-hint`} className="field__hint">
        {value.length} of {MAX_TAGS} tags. Residents and filters use these.
      </p>
      {shown && <p className="field__error">{shown}</p>}
    </fieldset>
  );
}
