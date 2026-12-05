import { useCallback, useRef, useState } from 'react';
import { useToast } from '../components/Toasts';

/**
 * Wraps a mutation: tracks `busy`, toasts errors, and optionally toasts a success message.
 * Returns the result, or undefined when it failed.
 */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const inflight = useRef(false);

  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      if (inflight.current) return undefined;
      inflight.current = true;
      setBusy(true);
      try {
        const out = await fn();
        if (success) toast.show(success, 'success');
        return out;
      } catch (e) {
        toast.error(e);
        return undefined;
      } finally {
        inflight.current = false;
        setBusy(false);
      }
    },
    [toast],
  );

  return { busy, run };
}
