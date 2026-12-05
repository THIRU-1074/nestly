// Nav badge counts: pending device approvals (admins) and unread chat messages (members).
// Polled every minute and refreshable on demand after an approval or a read. Failures (for
// example a feature route that is not deployed yet) just leave the badge at zero.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { chatApi } from '../api/chat';
import { devicesApi } from '../api/devices';
import type { Role } from '../api/types';
import type { BadgeKey } from '../nav';
import { isAdmin } from '../lib/roles';

type Counts = Record<BadgeKey, number>;

interface BadgeApi {
  counts: Counts;
  refresh: () => void;
  set: (key: BadgeKey, value: number) => void;
}

const BadgeContext = createContext<BadgeApi>({ counts: { devices: 0, chat: 0 }, refresh: () => {}, set: () => {} });

const POLL_MS = 60_000;

export function BadgeProvider({ role, children }: { role: Role; children: ReactNode }) {
  const [counts, setCounts] = useState<Counts>({ devices: 0, chat: 0 });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const next: Partial<Counts> = {};
      if (isAdmin(role)) {
        try {
          next.devices = (await devicesApi.list('PENDING')).length;
        } catch {
          next.devices = 0;
        }
      }
      if (role !== 'PLATFORM_ADMIN') {
        try {
          next.chat = (await chatApi.channels()).reduce((sum, c) => sum + c.unread, 0);
        } catch {
          next.chat = 0;
        }
      }
      if (!cancelled) setCounts((c) => ({ ...c, ...next }));
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [role, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  // Keep the same object when nothing changes: callers set this from effects that depend on the
  // context value, so a fresh object every time would re-render them in an endless loop.
  const set = useCallback((key: BadgeKey, value: number) => setCounts((c) => (c[key] === value ? c : { ...c, [key]: value })), []);
  const value = useMemo(() => ({ counts, refresh, set }), [counts, refresh, set]);
  return <BadgeContext.Provider value={value}>{children}</BadgeContext.Provider>;
}

export function useBadges(): BadgeApi {
  return useContext(BadgeContext);
}
