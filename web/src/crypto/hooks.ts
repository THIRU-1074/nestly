// React bindings for the key session.
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { MemberAdmin, MemberPii, SealedPii } from '../api/types';
import { openPii } from './pii';
import { vault, type VaultState } from './vault';

export function useVault(): VaultState {
  return useSyncExternalStore(vault.subscribe, vault.snapshot, vault.snapshot);
}

/** One member's PII as the UI can show it. */
export type PiiView =
  | { state: 'ok'; pii: MemberPii }
  | { state: 'none' } // no private details were entered
  | { state: 'locked'; message: string } // encrypted, and this browser cannot open it (yet)
  | { state: 'loading' };

async function view(pii: SealedPii | null): Promise<PiiView> {
  if (!pii) return { state: 'none' };
  try {
    return { state: 'ok', pii: await openPii(pii) };
  } catch (e) {
    return { state: 'locked', message: e instanceof Error ? e.message : 'Encrypted' };
  }
}

/** Decrypts the PII of a list of members; re-runs when keys become available. */
export function usePiiMap(members: MemberAdmin[] | undefined): Map<number, PiiView> {
  const { version, status, pg } = useVault();
  const [map, setMap] = useState<Map<number, PiiView>>(new Map());
  useEffect(() => {
    if (!members) return;
    let cancelled = false;
    void Promise.all(members.map(async (m) => [m.id, await view(m.pii)] as const)).then((pairs) => {
      if (!cancelled) setMap(new Map(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [members, version, status, pg]);
  return map;
}

/** Decrypts one sealed PII record (own profile). */
export function usePii(pii: SealedPii | null | undefined): PiiView {
  const { version, status, pg } = useVault();
  const [v, setV] = useState<PiiView>({ state: 'loading' });
  useEffect(() => {
    if (pii === undefined) return;
    let cancelled = false;
    void view(pii).then((out) => {
      if (!cancelled) setV(out);
    });
    return () => {
      cancelled = true;
    };
  }, [pii, version, status, pg]);
  return v;
}
