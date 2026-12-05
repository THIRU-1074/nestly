// Device binding. Browsers cannot read a MAC address, so the device identity is an ECDSA P-256
// key pair created here with extractable=false and kept in IndexedDB. Script can sign with the
// private key but can never read or export it. The server stores the SPKI public key per member
// and verifies a signature over a one-time nonce at every login, join and signup.
//
// The server verifies with SHA256withECDSAinP1363Format (DeviceProof.java): a raw 64-byte r||s
// signature, which is exactly what WebCrypto's ECDSA sign() returns. No DER conversion needed.
import { authApi } from './api/auth';
import type { DeviceProof } from './api/types';
import { idbGet, idbSet } from './lib/idb';

const KEY_NAME = 'device-key-v1';

let cached: Promise<CryptoKeyPair> | null = null;

function isKeyPair(v: unknown): v is CryptoKeyPair {
  const kp = v as CryptoKeyPair | undefined;
  return !!kp && kp.privateKey instanceof CryptoKey && kp.publicKey instanceof CryptoKey;
}

async function loadOrCreate(): Promise<CryptoKeyPair> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('This browser cannot create a secure device key. Open Nestly over HTTPS in a modern browser.');
  }
  const existing = await idbGet<CryptoKeyPair>(KEY_NAME);
  if (isKeyPair(existing)) return existing;
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false /* NON-extractable: the private key never leaves the browser's key store */,
    ['sign', 'verify'],
  );
  await idbSet(KEY_NAME, pair);
  return pair;
}

/** The device key pair, created on first use. Concurrent callers share one creation. */
export function deviceKey(): Promise<CryptoKeyPair> {
  if (!cached) {
    cached = loadOrCreate().catch((e: unknown) => {
      cached = null;
      throw e;
    });
  }
  return cached;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i] as number);
  return btoa(s);
}

/** base64 of the SPKI export of the public key (public keys are always exportable). */
export async function devicePublicKey(): Promise<string> {
  const { publicKey } = await deviceKey();
  return toBase64(await crypto.subtle.exportKey('spki', publicKey));
}

/** A short, human label for the approver, e.g. "Chrome on Android" (at most 80 chars). */
export function deviceLabel(ua: string = navigator.userAgent): string {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser\//.test(ua)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS\//.test(ua)
          ? 'Firefox'
          : /Chrome\/|CriOS\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Browser';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone/.test(ua)
      ? 'iPhone'
      : /iPad/.test(ua)
        ? 'iPad'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /CrOS/.test(ua)
              ? 'ChromeOS'
              : /Linux/.test(ua)
                ? 'Linux'
                : 'unknown OS';
  return `${browser} on ${os}`.slice(0, 80);
}

/**
 * Proves this browser holds the device key: fetches a fresh server nonce and signs its UTF-8
 * bytes with ECDSA/SHA-256. Each login, join and signup needs a new proof (nonces are single use).
 */
export async function proveDevice(): Promise<DeviceProof> {
  const { privateKey } = await deviceKey();
  const publicKey = await devicePublicKey();
  const { nonce } = await authApi.challenge();
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(nonce),
  );
  return { publicKey, nonce, signature: toBase64(signature), label: deviceLabel() };
}
