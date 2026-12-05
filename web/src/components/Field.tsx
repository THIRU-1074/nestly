// Labelled form controls. Each control gets an id, a visible label, an optional hint and an
// error message wired up with aria-describedby / aria-invalid.
import { useId, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { IconEye, IconEyeOff } from './Icons';

interface FieldShellProps {
  label: string;
  hint?: ReactNode;
  /** Shown under the control. A blank string marks the field invalid without a message (the form shows one). */
  error?: string;
  className?: string;
}

function describedBy(id: string, hint?: ReactNode, error?: string): string | undefined {
  const ids = [hint ? `${id}-hint` : '', error?.trim() ? `${id}-err` : ''].filter(Boolean);
  return ids.length ? ids.join(' ') : undefined;
}

function Shell({ id, label, hint, error, className, children }: FieldShellProps & { id: string; children: ReactNode }) {
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className ?? ''}`}>
      <label htmlFor={id} className="field__label">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="field__hint">
          {hint}
        </p>
      )}
      {error?.trim() && (
        <p id={`${id}-err`} className="field__error">
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, className, ...input }: FieldShellProps & InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId();
  const id = input.id ?? auto;
  return (
    <Shell id={id} label={label} hint={hint} error={error} className={className}>
      <input
        {...input}
        id={id}
        className="input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
      />
    </Shell>
  );
}

/**
 * A password input with a show/hide toggle and a Caps Lock warning (shown while the field has
 * focus and Caps Lock is on).
 */
export function PasswordField({
  label,
  hint,
  error,
  className,
  inputRef,
  ...input
}: FieldShellProps & Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { inputRef?: Ref<HTMLInputElement> }) {
  const auto = useId();
  const id = input.id ?? auto;
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const checkCaps = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState('CapsLock'));
  const capsId = `${id}-caps`;
  const described = [describedBy(id, hint, error), caps ? capsId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <Shell id={id} label={label} hint={hint} error={error} className={className}>
      <div className="password">
        <input
          {...input}
          ref={inputRef}
          id={id}
          type={shown ? 'text' : 'password'}
          className="input password__input"
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          onKeyDown={(e) => {
            checkCaps(e);
            input.onKeyDown?.(e);
          }}
          onKeyUp={(e) => {
            checkCaps(e);
            input.onKeyUp?.(e);
          }}
          onBlur={(e) => {
            setCaps(false);
            input.onBlur?.(e);
          }}
        />
        <button
          type="button"
          className="icon-btn password__toggle"
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          aria-controls={id}
          onClick={() => setShown((s) => !s)}
        >
          {shown ? <IconEyeOff size={18} /> : <IconEye size={18} />}
        </button>
      </div>
      <p id={capsId} className="field__caps" aria-live="polite">
        {caps ? 'Caps Lock is on' : ''}
      </p>
    </Shell>
  );
}

export function TextArea({ label, hint, error, className, ...input }: FieldShellProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const auto = useId();
  const id = input.id ?? auto;
  return (
    <Shell id={id} label={label} hint={hint} error={error} className={className}>
      <textarea
        rows={4}
        {...input}
        id={id}
        className="input input--area"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
      />
    </Shell>
  );
}

export function SelectField({
  label,
  hint,
  error,
  className,
  children,
  ...input
}: FieldShellProps & SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  const auto = useId();
  const id = input.id ?? auto;
  return (
    <Shell id={id} label={label} hint={hint} error={error} className={className}>
      <select
        {...input}
        id={id}
        className="input input--select"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
      >
        {children}
      </select>
    </Shell>
  );
}

/** Field errors from an ApiError (422) keyed by field name. */
export type FieldErrors = Record<string, string>;
