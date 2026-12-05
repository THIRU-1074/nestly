// Key setup at the account's turning points: join, signup, password change, PG-key setup and
// recovery. Everything here runs in the browser before (or instead of) talking to the server.
import { keysApi } from '../api/keys';
import type { MemberPii, NewMemberKey, NewPgKey, PasswordWrap, SealedPiiReq } from '../api/types';
import { utf8 } from './encoding';
import { generateKeyPair, newContentKey, passwordUnwrap, passwordWrap, seal, wrapSecret, type FreshKeyPair } from './envelope';
import { guard, KeyError } from './errors';
import { EMPTY_PII } from './pii';
import { generateRecoveryCode, normalizeRecoveryCode } from './recovery';
import { vault } from './vault';

export interface PreparedMemberKey {
  memberKey: NewMemberKey;
  fresh: FreshKeyPair;
}

/** Join: a new member key wrapped with the password being set. */
export async function prepareMemberKey(password: string): Promise<PreparedMemberKey> {
  return guard(async () => {
    const fresh = await generateKeyPair();
    return { fresh, memberKey: { publicKey: fresh.publicKey, privateWrap: await passwordWrap(fresh.d, password) } };
  });
}

export interface PreparedPgKey {
  pgKey: NewPgKey;
  recoveryCode: string;
}

/** A new PG key: recovery wrap under a fresh recovery code, and the owner's grant. */
export async function preparePgKey(ownerPublicKey: string): Promise<PreparedPgKey & { pg: FreshKeyPair }> {
  return guard(async () => {
    const pg = await generateKeyPair();
    const recoveryCode = generateRecoveryCode();
    const recoveryWrap = await passwordWrap(pg.d, normalizeRecoveryCode(recoveryCode));
    const ownerGrant = await wrapSecret(pg.d, ownerPublicKey);
    return { pg, recoveryCode, pgKey: { publicKey: pg.publicKey, recoveryWrap, ownerGrant } };
  });
}

export interface PreparedSignup extends PreparedMemberKey, PreparedPgKey {
  ownerPii?: SealedPiiReq;
}

/** Signup: member key, PG key with recovery code, and the owner's phone/email sealed to both. */
export async function prepareSignup(password: string, contact: Pick<MemberPii, 'phone' | 'email'>): Promise<PreparedSignup> {
  const member = await prepareMemberKey(password);
  const { pg, pgKey, recoveryCode } = await preparePgKey(member.fresh.publicKey);
  const ownerPii = await guard(async () => {
    const key = newContentKey();
    const pii: MemberPii = { ...EMPTY_PII, phone: contact.phone.trim(), email: contact.email.trim() };
    return {
      sealed: await seal(key, utf8(JSON.stringify(pii))),
      pgWrap: await wrapSecret(key, pg.publicKey),
      memberWrap: await wrapSecret(key, member.fresh.publicKey),
    };
  });
  return { ...member, pgKey, recoveryCode, ownerPii };
}

/**
 * Password change: unwraps the member key with the current password and re-wraps the same key
 * with the new one (sent in the same request). Undefined when the member has no key.
 */
export async function rewrapForNewPassword(current: string, next: string): Promise<PasswordWrap | undefined> {
  const status = await keysApi.me();
  if (!status.memberKey) return undefined;
  const wrap = status.memberKey.privateWrap;
  const d = await guard(() => passwordUnwrap(wrap, current), 'wrong-password');
  return guard(() => passwordWrap(d, next));
}

/** Owner recovery: the recovery code unwraps the PG key, which is granted to the owner's current key. */
export async function restoreWithRecoveryCode(code: string, myMemberId: number): Promise<void> {
  const info = await keysApi.recovery();
  const d = await guard(() => passwordUnwrap(info.recoveryWrap, normalizeRecoveryCode(code)), 'wrong-code');
  await vault.adoptRecoveredPg(d);
  const me = vault.memberKey();
  const wrap = await guard(() => wrapSecret(d, me.publicKey));
  await keysApi.grant({ memberId: myMemberId, memberKeyId: me.keyId, wrap });
  await vault.refresh();
  vault.bump();
}

/** A new recovery code replaces the old one (owner, with the PG key unlocked). */
export async function rotateRecoveryCode(): Promise<string> {
  const pg = vault.pgKey();
  const code = generateRecoveryCode();
  const wrap = await guard(() => passwordWrap(pg.d, normalizeRecoveryCode(code)));
  await keysApi.setRecovery(wrap);
  return code;
}

/** A PG created before encryption: the owner's browser makes its key. */
export async function setUpPgKey(): Promise<string> {
  if (!vault.hasMemberKey()) throw new KeyError('locked');
  const { pgKey, recoveryCode } = await preparePgKey(vault.memberKey().publicKey);
  await keysApi.createPgKey(pgKey);
  await vault.refresh();
  vault.bump();
  return recoveryCode;
}
