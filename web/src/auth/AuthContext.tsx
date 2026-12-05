// Session state for the whole app. On boot the client tries POST /api/auth/refresh once (the
// HttpOnly cookie is the only credential that survives a reload). Sign-in, join and signup each
// send a fresh device proof; DEVICE_PENDING / DEVICE_REJECTED surface as ApiErrors to the caller.
//
// End-to-end encryption hooks in here too, because the password is only ever available at these
// moments: sign-in unwraps the member key, join and signup create keys (signup also the PG key and
// its recovery code), and sign-out forgets the cached key. The vault follows every session change.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authApi } from '../api/auth';
import { api } from '../api/client';
import type { JoinReq, Me, MemberPii, SignupReq } from '../api/types';
import { prepareMemberKey, prepareSignup } from '../crypto/account';
import { forgetDmKeys } from '../crypto/dm';
import { vault } from '../crypto/vault';
import { proveDevice } from '../device';
import { applyAccent } from '../lib/theme';

export type SessionStatus = 'booting' | 'anon' | 'authed';

/** Progress of a sign-in / join / signup, for the button label. */
export type AuthStage = 'device' | 'securing' | 'unlocking';

export type SignupInput = Omit<SignupReq, 'device' | 'memberKey' | 'pgKey' | 'ownerPii'> & Pick<MemberPii, 'phone' | 'email'>;

interface AuthApi {
  status: SessionStatus;
  me: Me | null;
  signIn: (loginId: string, password: string, onStage?: (s: AuthStage) => void) => Promise<Me>;
  join: (req: Omit<JoinReq, 'device' | 'memberKey'>, onStage?: (s: AuthStage) => void) => Promise<Me>;
  /** Resolves with the new owner and the PG's recovery code (shown once). */
  signup: (req: SignupInput, onStage?: (s: AuthStage) => void) => Promise<{ me: Me; recoveryCode: string }>;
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
      void vault.attach(next);
    });
    bootOnce().then((ok) => {
      if (!ok) setStatus((s) => (s === 'booting' ? 'anon' : s));
    });
    return off;
  }, []);

  useEffect(() => {
    applyAccent(me?.pg?.accent);
  }, [me?.pg?.accent]);

  const signIn = useCallback(async (loginId: string, password: string, onStage?: (s: AuthStage) => void) => {
    const id = normaliseLoginId(loginId);
    // The platform admin signs in with an email and no device binding (and holds no keys).
    onStage?.('device');
    const device = id.includes('@') ? undefined : await proveDevice();
    const res = await authApi.login({ loginId: id, password, device });
    if (res.memberKey) {
      onStage?.('unlocking');
      try {
        await vault.unlockRecord(res.me.id, password, res.memberKey);
      } catch {
        // The password was right (the server checked it) but the key did not open: sign in anyway;
        // the app shows the locked state and its unlock prompt.
      }
    }
    const out = api.acceptAuth(res);
    if (!res.memberKey && res.me.role !== 'PLATFORM_ADMIN') {
      // A member from before encryption: make their first key now, while we have the password.
      void vault.createKeyWithPassword(password).catch(() => undefined);
    }
    return out;
  }, []);

  const join = useCallback(async (req: Omit<JoinReq, 'device' | 'memberKey'>, onStage?: (s: AuthStage) => void) => {
    onStage?.('securing');
    const key = await prepareMemberKey(req.password);
    onStage?.('device');
    const device = await proveDevice();
    const res = await authApi.join({ ...req, inviteCode: req.inviteCode.trim().toUpperCase(), device, memberKey: key.memberKey });
    await vault.adoptFresh(res.me.id, key.fresh);
    return api.acceptAuth(res);
  }, []);

  const signup = useCallback(async (req: SignupInput, onStage?: (s: AuthStage) => void) => {
    onStage?.('securing');
    const { phone, email, ...rest } = req;
    const prepared = await prepareSignup(req.password, { phone, email });
    onStage?.('device');
    const device = await proveDevice();
    const res = await authApi.signup({
      ...rest,
      device,
      memberKey: prepared.memberKey,
      pgKey: prepared.pgKey,
      ownerPii: prepared.ownerPii,
    });
    await vault.adoptFresh(res.me.id, prepared.fresh);
    return { me: api.acceptAuth(res), recoveryCode: prepared.recoveryCode };
  }, []);

  const signOut = useCallback(async () => {
    forgetDmKeys();
    await vault.clear();
    await api.logout();
  }, []);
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
