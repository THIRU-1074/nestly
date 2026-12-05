// End-to-end encrypted direct messages. Each DM channel has a channel key (with generations); the
// first sender creates generation 1 and wraps it to both participants' member keys. Message bodies
// are Sealed JSON naming their generation (k). If a participant re-keys (new invite), the other
// participant's browser re-wraps the channel key for them (key maintenance, or right before sending).
// A generation nobody can open any more is simply replaced by a new one for new messages.
import type { ChatChannel, ChatMessage, KeyWrap, PublicKeyRef, Sealed, WrapReq } from '../api/types';
import { fromUtf8, utf8 } from './encoding';
import { newContentKey, open, seal, unwrapSecret, wrapSecret } from './envelope';
import { guard, KeyError } from './errors';
import { vault } from './vault';

export const UNREADABLE = 'Message unavailable: it was encrypted for an older key.';

/** A message as the UI shows it: body decrypted, or `unreadable` when no key of ours opens it. */
export type ShownMessage = ChatMessage & { unreadable?: boolean };

const known = new Map<number, ChatChannel>();
const opened = new Map<string, Uint8Array>();

const slot = (channelId: number, gen: number, keyId: string) => `${channelId}:${gen}:${keyId}`;

/** Remembers channels (their kind, and for DMs the key info) from list/open/key responses. */
export function rememberChannel(c: ChatChannel): void {
  known.set(c.id, c);
}

export function knownChannel(id: number): ChatChannel | undefined {
  return known.get(id);
}

/** The raw key of a generation, if one of my wraps opens it. */
async function keyFor(channelId: number, gen: number): Promise<Uint8Array | null> {
  if (!vault.hasMemberKey()) return null;
  const me = vault.memberKey();
  const id = slot(channelId, gen, me.keyId);
  const cached = opened.get(id);
  if (cached) return cached;
  const w = known.get(channelId)?.keys?.mine.find((x) => x.gen === gen);
  if (!w || w.wrap.to !== me.keyId) return null;
  try {
    const key = await unwrapSecret(w.wrap, me.privateKey);
    opened.set(id, key);
    return key;
  } catch {
    return null;
  }
}

/**
 * Decrypts a DM message. Returns null when the channel's key info is missing or stale (the caller
 * refetches channels and tries again); plaintext channels pass through.
 */
export async function tryOpenMessage(m: ChatMessage): Promise<ShownMessage | null> {
  if (!m.encrypted) return m;
  let s: Sealed;
  try {
    s = JSON.parse(m.body) as Sealed;
  } catch {
    return { ...m, body: UNREADABLE, unreadable: true };
  }
  const gen = s.k ?? 0;
  const key = await keyFor(m.channelId, gen);
  if (!key) {
    const c = known.get(m.channelId);
    // Known channel, and this generation is not one of mine: retrying will not help.
    if (c?.keys && (c.keys.latestGen >= gen || c.keys.mine.some((x) => x.gen === gen))) return { ...m, body: UNREADABLE, unreadable: true };
    return null;
  }
  try {
    return { ...m, body: fromUtf8(await open(key, s)) };
  } catch {
    return { ...m, body: UNREADABLE, unreadable: true };
  }
}

export function unreadable(m: ChatMessage): ShownMessage {
  return m.encrypted ? { ...m, body: UNREADABLE, unreadable: true } : m;
}

export interface KeyPost {
  channelId: number;
  gen: number;
  wraps: WrapReq[];
}

/**
 * Seals {@code text} for a DM. Uses the newest generation I can open (first re-wrapping it for the
 * other person if they re-keyed), or creates a new generation for both of us. `postKeys` stores
 * wraps on the server and returns the updated channel.
 */
export async function sealForChannel(
  channel: ChatChannel,
  myId: number,
  text: string,
  postKeys: (p: KeyPost) => Promise<ChatChannel>,
): Promise<string> {
  const keys = channel.keys;
  const other = channel.other;
  if (!keys || !other) throw new KeyError('failed');
  rememberChannel(channel);
  const me = vault.memberKey();
  const mine = [...keys.mine].sort((a, b) => b.gen - a.gen);
  let gen = 0;
  let key: Uint8Array | null = null;
  for (const w of mine) {
    key = await keyFor(channel.id, w.gen);
    if (key) {
      gen = w.gen;
      break;
    }
  }
  if (!keys.peerKey) throw new KeyError('peer-no-key');
  const peer = keys.peerKey;
  if (key) {
    if (!keys.peerGens.includes(gen)) {
      const k = key;
      const wrap = await guard(() => wrapSecret(k, peer.publicKey));
      rememberChannel(await postKeys({ channelId: channel.id, gen, wraps: [{ memberId: other.id, memberKeyId: peer.keyId, wrap }] }));
    }
  } else {
    gen = keys.latestGen + 1;
    const fresh = newContentKey();
    const wraps = await guard(async () => [
      { memberId: myId, memberKeyId: me.keyId, wrap: await wrapSecret(fresh, me.publicKey) },
      { memberId: other.id, memberKeyId: peer.keyId, wrap: await wrapSecret(fresh, peer.publicKey) },
    ]);
    rememberChannel(await postKeys({ channelId: channel.id, gen, wraps }));
    opened.set(slot(channel.id, gen, me.keyId), fresh);
    key = fresh;
  }
  const k = key;
  return JSON.stringify(await guard(() => seal(k, utf8(text), gen)));
}

/** Key maintenance: re-wraps a channel key I hold for the other participant's new key. */
export async function rewrapFor(myKey: CryptoKey, job: { myWrap: KeyWrap; key: PublicKeyRef }): Promise<KeyWrap> {
  const channelKey = await unwrapSecret(job.myWrap, myKey);
  return wrapSecret(channelKey, job.key.publicKey);
}

export function forgetDmKeys(): void {
  known.clear();
  opened.clear();
}
