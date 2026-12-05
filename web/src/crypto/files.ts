// Encrypted files (payment proofs, complaint photos, bill files). The browser checks type and size,
// then seals [u16 BE header length][header JSON {type,name}][bytes] under a random key; the
// original MIME type lives only inside. The key is wrapped to the PG key (owner/managers) and to the
// uploader. The server stores ciphertext and can no longer sniff magic bytes, so the check is here.
import type { FileEnvelope, SealedFile } from '../api/types';
import { buf, fromB64, fromUtf8, utf8 } from './encoding';
import { decryptWithIv, encryptWithIv, newContentKey, unwrapSecret, wrapSecret } from './envelope';
import { guard, KeyError } from './errors';
import { vault } from './vault';

export const MAX_FILE_BYTES = 1_000_000;
export const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export type AllowedType = (typeof ALLOWED_TYPES)[number];

/** The real type from magic bytes (the same rules the server used before files were encrypted). */
export function sniff(b: Uint8Array): AllowedType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 12 && fromUtf8(b.subarray(0, 4)) === 'RIFF' && fromUtf8(b.subarray(8, 12)) === 'WEBP') return 'image/webp';
  if (b.length >= 5 && fromUtf8(b.subarray(0, 5)) === '%PDF-') return 'application/pdf';
  return null;
}

export class FileRejected extends Error {}

export interface SealedUpload {
  ciphertext: Blob;
  envelope: FileEnvelope;
}

export async function sealFile(file: Blob, name: string): Promise<SealedUpload> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length === 0) throw new FileRejected('The file is empty.');
  if (bytes.length > MAX_FILE_BYTES) throw new FileRejected('Files must be under 1 MB.');
  const type = sniff(bytes);
  if (!type) throw new FileRejected('Only JPEG, PNG, WebP images or PDF files are accepted.');
  const pg = vault.pgPublicKey();
  const me = vault.memberKey();
  return guard(async () => {
    const header = utf8(JSON.stringify({ type, name: name.slice(0, 120) }));
    const plain = new Uint8Array(2 + header.length + bytes.length);
    plain[0] = header.length >> 8;
    plain[1] = header.length & 0xff;
    plain.set(header, 2);
    plain.set(bytes, 2 + header.length);
    const key = newContentKey();
    const { iv, ct } = await encryptWithIv(key, plain);
    const wraps = [await wrapSecret(key, pg.publicKey), await wrapSecret(key, me.publicKey)];
    return { ciphertext: new Blob([buf(ct)], { type: 'application/octet-stream' }), envelope: { v: 1, iv, wraps } };
  });
}

/** Decrypts a downloaded file to a Blob of its original type (only the four allowed types). */
export async function openFile(f: SealedFile): Promise<Blob> {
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
    const wrap = f.envelope.wraps.find((w) => w.to === c.to);
    if (!wrap) continue;
    return guard(async () => {
      const key = await unwrapSecret(wrap, c.key);
      const plain = await decryptWithIv(key, f.envelope.iv, fromB64(f.data));
      const len = ((plain[0] ?? 0) << 8) | (plain[1] ?? 0);
      const header = JSON.parse(fromUtf8(plain.subarray(2, 2 + len))) as { type?: string };
      const body = plain.slice(2 + len);
      // Trust the bytes, not the header, for what the browser renders.
      const type = sniff(body) ?? 'application/octet-stream';
      if (header.type && header.type !== type) throw new KeyError('failed');
      return new Blob([buf(body)], { type });
    });
  }
  throw new KeyError(vault.snapshot().admin && !vault.hasPgKey() ? 'no-access' : 'not-for-you');
}
