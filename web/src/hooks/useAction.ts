import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../components/Toasts';

/** How long `done` stays true after a success, for the button's brief checkmark. */
const DONE_MS = 1200;

/**
 * A flag that is true for a moment after `flash()` (pair it with <BusyLabel done>), for forms
 * that manage their own busy state.
 */
export function useDoneFlash(): [boolean, () => void] {
  const [done, setDone] = useState(false);
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const flash = useCallback(() => {
    window.clearTimeout(timer.current);
    setDone(true);
    timer.current = window.setTimeout(() => setDone(false), DONE_MS);
  }, []);
  return [done, flash];
}

/**
 * Wraps a mutation: tracks `busy`, toasts errors, and optionally toasts a success message.
 * `done` is true for a moment after a success (pair it with <BusyLabel>).
 * Returns the result, or undefined when it failed.
 */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [done, flashDone] = useDoneFlash();
  const inflight = useRef(false);

  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      if (inflight.current) return undefined;
      inflight.current = true;
      setBusy(true);
      try {
        const out = await fn();
        if (success) toast.show(success, 'success');
        flashDone();
        return out;
      } catch (e) {
        toast.error(e);
        return undefined;
      } finally {
        inflight.current = false;
        setBusy(false);
      }
    },
    [toast, flashDone],
  );

  return { busy, done, run };
}
