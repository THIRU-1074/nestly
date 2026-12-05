// Nestly's end-to-end envelope format, in WebCrypto. The Java twin is dev.thiru.nestly.crypto.E2e
// (the demo seed and tests); scripts/crypto-interop.mjs proves both directions agree.
//
//   Sealed       {v:1, k?, iv, ct}   AES-256-GCM, 12-byte random IV, 128-bit tag appended, no AAD
//   KeyWrap      {to, epk, salt, iv, ct}   a 32-byte secret for one recipient P-256 key (ECIES):
//                ephemeral ECDH -> 32-byte x coordinate -> HKDF-SHA256(salt 16 B, info
//                "nestly-wrap-v1") -> AES-256-GCM key -> encrypt the secret. to = recipient key id.
//   PasswordWrap {v:1, kdf:"PBKDF2-SHA256", iter:600000, salt, iv, ct}
//
// Public keys are base64 SPKI; keyId = hex of the first 16 bytes of SHA-256(SPKI). A private key
// is only ever handled as its 32-byte scalar d inside a wrap, and imported as a JWK.
//
// PBKDF2 at 600,000 iterations takes about a second on a phone. WebCrypto runs it off the main
// thread in every current browser (subtle.deriveBits is asynchronous), so the page stays responsive
// while the UI shows "Unlocking your data…"; no Worker is needed.
//
// This module has no DOM or React imports so it also runs in Node (the interop script).
import type { KeyWrap, PasswordWrap, Sealed } from '../api/types';
import { buf, fromB64, fromB64Url, randomBytes, toB64, toB64Url, toHex, utf8 } from './encoding';

export const PBKDF2_ITERATIONS = 600_000;
export const WRAP_INFO = 'nestly-wrap-v1';
const KDF = 'PBKDF2-SHA256' as const;
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('This browser cannot encrypt. Open Nestly over HTTPS in a current browser.');
  return s;
}

// ------------------------------------------------------------------ keys

/** Hex of the first 16 bytes of SHA-256 over the SPKI bytes. */
export async function keyId(spkiB64: string): Promise<string> {
  const digest = new Uint8Array(await subtle().digest('SHA-256', buf(fromB64(spkiB64))));
  return toHex(digest.subarray(0, 16));
}

export interface FreshKeyPair {
  publicKey: string; // base64 SPKI
  d: Uint8Array; // private scalar, 32 bytes; wrap it, then drop it
}

/** A new P-256 ECDH key pair. It is extractable only so its scalar can be wrapped right away. */
export async function generateKeyPair(): Promise<FreshKeyPair> {
  const pair = await subtle().generateKey(CURVE, true, ['deriveBits']);
  const spki = new Uint8Array(await subtle().exportKey('spki', pair.publicKey));
  const jwk = await subtle().exportKey('jwk', pair.privateKey);
  if (!jwk.d) throw new Error('Key export failed');
  return { publicKey: toB64(spki), d: fromB64Url(jwk.d) };
}

async function importPublic(spkiB64: string): Promise<CryptoKey> {
  return subtle().importKey('spki', buf(fromB64(spkiB64)), CURVE, true, []);
}

/**
 * Imports a private key from its scalar and its public key (JWK needs x and y). Non-extractable by
 * default: script can use it for ECDH but never read it back.
 */
export async function importPrivate(d: Uint8Array, spkiB64: string, extractable = false): Promise<CryptoKey> {
  const pub = await subtle().exportKey('jwk', await importPublic(spkiB64));
  const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y, d: toB64Url(d), ext: extractable };
  return subtle().importKey('jwk', jwk, CURVE, extractable, ['deriveBits']);
}

/**
 * Checks that a private key belongs to a public key by wrapping a random secret to the public key
 * and opening it with the private one (WebCrypto does not derive public keys from scalars).
 */
export async function keyMatches(privateKey: CryptoKey, spkiB64: string): Promise<boolean> {
  const probe = randomBytes(32);
  try {
    const back = await unwrapSecret(await wrapSecret(probe, spkiB64), privateKey);
    return toHex(back) === toHex(probe);
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ AES-GCM

async function aes(raw: Uint8Array, usage: KeyUsage[]): Promise<CryptoKey> {
  return subtle().importKey('raw', buf(raw), { name: 'AES-GCM' }, false, usage);
}

async function gcmEncrypt(key: Uint8Array, iv: Uint8Array, plain: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv) }, await aes(key, ['encrypt']), buf(plain)));
}

async function gcmDecrypt(key: Uint8Array, iv: Uint8Array, ct: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(iv) }, await aes(key, ['decrypt']), buf(ct)));
}

/** A random 32-byte content key. */
export function newContentKey(): Uint8Array {
  return randomBytes(32);
}

export async function seal(key: Uint8Array, plain: Uint8Array, gen?: number): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await gcmEncrypt(key, iv, plain);
  const out: Sealed = { v: 1, iv: toB64(iv), ct: toB64(ct) };
  if (gen !== undefined) out.k = gen;
  return out;
}

export async function open(key: Uint8Array, s: Sealed): Promise<Uint8Array> {
  if (s.v !== 1) throw new Error('Unknown envelope version');
  return gcmDecrypt(key, fromB64(s.iv), fromB64(s.ct));
}

/** Raw AES-GCM with a caller-held IV (files keep the IV in their envelope and the ciphertext apart). */
export async function encryptWithIv(key: Uint8Array, plain: Uint8Array): Promise<{ iv: string; ct: Uint8Array }> {
  const iv = randomBytes(12);
  return { iv: toB64(iv), ct: await gcmEncrypt(key, iv, plain) };
}

export async function decryptWithIv(key: Uint8Array, ivB64: string, ct: Uint8Array): Promise<Uint8Array> {
  return gcmDecrypt(key, fromB64(ivB64), ct);
}

// ------------------------------------------------------------------ key wraps (ECIES)

async function ecdh(privateKey: CryptoKey, publicKey: CryptoKey): Promise<Uint8Array> {
  return new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256));
}

async function hkdf(ikm: Uint8Array, salt: Uint8Array): Promise<Uint8Array> {
  const base = await subtle().importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(utf8(WRAP_INFO)) }, base, 256),
  );
}

/** Wraps a 32-byte secret for the holder of {@code recipientSpki}. */
export async function wrapSecret(secret: Uint8Array, recipientSpki: string): Promise<KeyWrap> {
  const recipient = await importPublic(recipientSpki);
  const eph = await subtle().generateKey(CURVE, true, ['deriveBits']);
  const salt = randomBytes(16);
  const kek = await hkdf(await ecdh(eph.privateKey, recipient), salt);
  const iv = randomBytes(12);
  const ct = await gcmEncrypt(kek, iv, secret);
  const epk = new Uint8Array(await subtle().exportKey('spki', eph.publicKey));
  return { to: await keyId(recipientSpki), epk: toB64(epk), salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) };
}

export async function unwrapSecret(w: KeyWrap, recipient: CryptoKey): Promise<Uint8Array> {
  const epk = await importPublic(w.epk);
  const kek = await hkdf(await ecdh(recipient, epk), fromB64(w.salt));
  return gcmDecrypt(kek, fromB64(w.iv), fromB64(w.ct));
}

// ------------------------------------------------------------------ password wraps

async function pbkdf2(secret: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const base = await subtle().importKey('raw', buf(utf8(secret)), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations }, base, 256));
}

export async function passwordWrap(secret: Uint8Array, password: string, iterations = PBKDF2_ITERATIONS): Promise<PasswordWrap> {
  const salt = randomBytes(16);
  const kek = await pbkdf2(password, salt, iterations);
  const iv = randomBytes(12);
  const ct = await gcmEncrypt(kek, iv, secret);
  return { v: 1, kdf: KDF, iter: iterations, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct) };
}

/** Throws (AES-GCM authentication failure) when the password is wrong. */
export async function passwordUnwrap(w: PasswordWrap, password: string): Promise<Uint8Array> {
  if (w.v !== 1 || w.kdf !== KDF) throw new Error('Unknown key format');
  const kek = await pbkdf2(password, fromB64(w.salt), w.iter);
  return gcmDecrypt(kek, fromB64(w.iv), fromB64(w.ct));
}
