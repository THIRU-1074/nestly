// PG recovery codes: 28 characters of Crockford base32 (140 bits), shown as 7 groups of 4. The
// alphabet has no I, L, O or U, so a code survives being read aloud or written by hand; when typed
// back, I and L read as 1 and O as 0, case and separators do not matter. The PBKDF2 input is the
// normalized code (same rule as E2e.normalizeRecoveryCode in Java).
import { randomBytes } from './encoding';

export const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 28;

export function generateRecoveryCode(): string {
  // 32 symbols = 5 bits: take the low 5 bits of each random byte (unbiased, 256 is a multiple of 32).
  const chars = Array.from(randomBytes(LENGTH), (b) => RECOVERY_ALPHABET[b & 31] as string);
  return formatRecoveryCode(chars.join(''));
}

export function normalizeRecoveryCode(code: string): string {
  let out = '';
  for (const raw of code.toUpperCase()) {
    const c = raw === 'I' || raw === 'L' ? '1' : raw === 'O' ? '0' : raw;
    if (RECOVERY_ALPHABET.includes(c)) out += c;
  }
  return out;
}

export function formatRecoveryCode(code: string): string {
  return (normalizeRecoveryCode(code).match(/.{1,4}/g) ?? []).join('-');
}

/** Rough check before the slow PBKDF2 step: the right number of valid characters. */
export function looksLikeRecoveryCode(code: string): boolean {
  return normalizeRecoveryCode(code).length === LENGTH;
}
