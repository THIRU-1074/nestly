// Member PII (phone, email, address, emergency contact, ID proof): one sealed JSON blob per member,
// its content key wrapped to the PG key and, once they have one, to the member's own key.
import type { MemberPii, PublicKeyRef, SealedPii, SealedPiiReq } from '../api/types';
import { fromUtf8, utf8 } from './encoding';
import { newContentKey, open, seal, unwrapSecret, wrapSecret } from './envelope';
import { guard, KeyError } from './errors';
import { vault } from './vault';

export const EMPTY_PII: MemberPii = { phone: '', email: '', homeAddress: '', emergencyContact: '', idProofType: '', idProofNumber: '' };

/** Format and length rules (moved here from the server, which can no longer read PII). */
export const PII_LIMITS: Record<keyof MemberPii, number> = {
  phone: 16,
  email: 120,
  homeAddress: 300,
  emergencyContact: 120,
  idProofType: 40,
  idProofNumber: 40,
};

export const PHONE_RE = /^[+0-9 ]{8,16}$/;

export function validatePii(p: MemberPii, phoneRequired: boolean): Record<string, string> {
  const e: Record<string, string> = {};
  if (phoneRequired || p.phone.trim()) {
    if (!PHONE_RE.test(p.phone.trim())) e.phone = 'Enter a phone number, like +91 98765 43210';
  }
  if (p.email.trim() && !/^\S+@\S+\.\S+$/.test(p.email.trim())) e.email = 'Enter a valid email or leave it blank';
  for (const [k, max] of Object.entries(PII_LIMITS) as [keyof MemberPii, number][]) {
    if (p[k].length > max) e[k] = `Use at most ${max} characters`;
  }
  return e;
}

function clean(p: MemberPii): MemberPii {
  return {
    phone: p.phone.trim(),
    email: p.email.trim(),
    homeAddress: p.homeAddress.trim(),
    emergencyContact: p.emergencyContact.trim(),
    idProofType: p.idProofType.trim(),
    idProofNumber: p.idProofNumber.trim(),
  };
}

/** Seals PII to the PG key (and to the member's current key when they have one). */
export async function sealPii(pii: MemberPii, memberKey: PublicKeyRef | null): Promise<SealedPiiReq> {
  const pg = vault.pgPublicKey();
  return guard(async () => {
    const key = newContentKey();
    const sealed = await seal(key, utf8(JSON.stringify(clean(pii))));
    const pgWrap = await wrapSecret(key, pg.publicKey);
    const memberWrap = memberKey ? await wrapSecret(key, memberKey.publicKey) : undefined;
    return memberWrap ? { sealed, pgWrap, memberWrap } : { sealed, pgWrap };
  });
}

/** Opens sealed PII with the member key (own record) or the PG key (owner/manager). */
export async function openPii(s: SealedPii): Promise<MemberPii> {
  const candidates: { to: string; key: CryptoKey }[] = [];
  if (vault.hasMemberKey()) {
    const m = vault.memberKey();
    candidates.push({ to: m.keyId, key: m.privateKey });
  }
  if (vault.hasPgKey()) {
    const p = vault.pgKey();
    candidates.push({ to: p.keyId, key: p.privateKey });
  }
  for (const c of candidates) {
    const wrap = s.wraps.find((w) => w.to === c.to);
    if (!wrap) continue;
    return guard(async () => {
      const content = await unwrapSecret(wrap, c.key);
      const parsed = JSON.parse(fromUtf8(await open(content, s.sealed))) as Partial<MemberPii>;
      return { ...EMPTY_PII, ...parsed };
    });
  }
  throw new KeyError(vault.snapshot().admin ? 'no-access' : 'not-for-you');
}
