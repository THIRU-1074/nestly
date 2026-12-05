// Session state for the whole app. On boot the client tries POST /api/auth/refresh once (the
// HttpOnly cookie is the only credential that survives a reload). Sign-in, join and signup each
// send a fresh device proof; DEVICE_PENDING / DEVICE_REJECTED surface as ApiErrors to the caller.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authApi } from '../api/auth';
import { api } from '../api/client';
import type { JoinReq, Me, SignupReq } from '../api/types';
import { proveDevice } from '../device';
import { applyAccent } from '../lib/theme';

export type SessionStatus = 'booting' | 'anon' | 'authed';

interface AuthApi {
  status: SessionStatus;
  me: Me | null;
  signIn: (loginId: string, password: string) => Promise<Me>;
  join: (req: Omit<JoinReq, 'device'>) => Promise<Me>;
  signup: (req: Omit<SignupReq, 'device'>) => Promise<Me>;
  signOut: () => Promise<void>;
  setMe: (me: Me) => void;
}

const AuthContext = createContext<AuthApi | null>(null);

// One boot refresh per page load, even under React StrictMode's double effects.
let boot: Promise<boolean> | null = null;
function bootOnce(): Promise<boolean> {
  if (!boot) boot = api.refresh();
  return boot;
}

/** Member codes are case-insensitive ("srv-0042" works); emails are left alone. */
export function normaliseLoginId(raw: string): string {
  const id = raw.trim();
  return id.includes('@') ? id : id.toUpperCase();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMeState] = useState<Me | null>(api.currentMe);
  const [status, setStatus] = useState<SessionStatus>(api.currentMe ? 'authed' : 'booting');

  useEffect(() => {
    const off = api.onSession((next) => {
      setMeState(next);
      setStatus(next ? 'authed' : 'anon');
    });
    bootOnce().then((ok) => {
      if (!ok) setStatus((s) => (s === 'booting' ? 'anon' : s));
    });
    return off;
  }, []);

  useEffect(() => {
    applyAccent(me?.pg?.accent);
  }, [me?.pg?.accent]);

  const signIn = useCallback(async (loginId: string, password: string) => {
    const id = normaliseLoginId(loginId);
    // The platform admin signs in with an email and no device binding.
    const device = id.includes('@') ? undefined : await proveDevice();
    return api.acceptAuth(await authApi.login({ loginId: id, password, device }));
  }, []);

  const join = useCallback(async (req: Omit<JoinReq, 'device'>) => {
    const device = await proveDevice();
    return api.acceptAuth(await authApi.join({ ...req, inviteCode: req.inviteCode.trim().toUpperCase(), device }));
  }, []);

  const signup = useCallback(async (req: Omit<SignupReq, 'device'>) => {
    const device = await proveDevice();
    return api.acceptAuth(await authApi.signup({ ...req, device }));
  }, []);

  const signOut = useCallback(() => api.logout(), []);
  const setMe = useCallback((next: Me) => api.updateMe(next), []);

  const value = useMemo<AuthApi>(
    () => ({ status, me, signIn, join, signup, signOut, setMe }),
    [status, me, signIn, join, signup, signOut, setMe],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** The signed-in member. Only call inside routes guarded by RequireAuth. */
export function useMe(): Me {
  const { me } = useAuth();
  if (!me) throw new Error('useMe called without a session');
  return me;
}
