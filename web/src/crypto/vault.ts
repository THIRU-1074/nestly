// The browser's key session. It holds:
//   - the member's private key as a NON-extractable CryptoKey, cached in IndexedDB so reloads work
//     without the password (signing out deletes it);
//   - for owners/managers with a grant, the PG private key, unwrapped from the grant once per page
//     load and kept in memory only (its scalar is needed to grant it to new managers).
// React reads it through useVault() (useSyncExternalStore).
import { ApiError } from '../api/client';
import { keysApi } from '../api/keys';
import type { KeyStatus, Me, MemberKeyRecord, PublicKeyRef } from '../api/types';
import { idbDel, idbGet, idbSet } from '../lib/idb';
import { generateKeyPair, importPrivate, keyId, keyMatches, passwordUnwrap, passwordWrap, unwrapSecret, type FreshKeyPair } from './envelope';
import { guard, KeyError } from './errors';

const IDB_KEY = 'member-key-v1';

interface StoredKey {
  memberId: number;
  keyId: string;
  publicKey: string;
  privateKey: CryptoKey;
}

/**
 * off: signed out or platform admin. loading: checking. locked: the member has a key but this
 * browser does not hold it (enter the password). no-key: the member has no key yet (created before
 * encryption; the password makes one). ready: the member key is usable.
 */
export type VaultStatus = 'off' | 'loading' | 'locked' | 'no-key' | 'ready';
/** none: not an admin. no-key: the PG has no key. waiting: admin without a grant yet. ready: PG key usable. */
export type PgAccess = 'none' | 'no-key' | 'waiting' | 'ready';

export interface VaultState {
  status: VaultStatus;
  pg: PgAccess;
  admin: boolean;
  memberKeyId: string | null;
  pgKeyId: string | null;
  /** Bumps whenever keys become usable or key maintenance changed something: refetch encrypted views. */
  version: number;
}

const INITIAL: VaultState = { status: 'off', pg: 'none', admin: false, memberKeyId: null, pgKeyId: null, version: 0 };

export interface MemberKey {
  keyId: string;
  publicKey: string;
  privateKey: CryptoKey;
}

export interface PgKey extends PublicKeyRef {
  privateKey: CryptoKey;
  /** The scalar, for wrapping the PG key to another manager or a new recovery code. */
  d: Uint8Array;
}

class Vault {
  private state: VaultState = INITIAL;
  private readonly listeners = new Set<() => void>();
  private memberId: number | null = null;
  private member: StoredKey | null = null;
  private pgPublic: PublicKeyRef | null = null;
  private pg: PgKey | null = null;
  private seq = 0;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  readonly snapshot = (): VaultState => this.state;

  private set(patch: Partial<VaultState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** Tells encrypted views to reload (after maintenance re-wrapped something). */
  bump(): void {
    this.set({ version: this.state.version + 1 });
  }

  private forget(): void {
    this.memberId = null;
    this.member = null;
    this.pg = null;
    this.pgPublic = null;
  }

  /** Follows the session: called on sign-in, sign-out and every token refresh. */
  async attach(me: Me | null): Promise<void> {
    if (!me || me.role === 'PLATFORM_ADMIN') {
      this.seq++;
      this.forget();
      this.set({ ...INITIAL, version: this.state.version + 1 });
      return;
    }
    // A token refresh re-announces the same member: nothing to redo.
    if (this.memberId === me.id && this.state.status !== 'off') return;
    this.memberId = me.id;
    this.member = this.member?.memberId === me.id ? this.member : null;
    this.set({ status: 'loading' });
    await this.refresh();
  }

  /** Re-reads the key status from the server (e.g. to see whether a grant has arrived). */
  async refresh(): Promise<void> {
    const seq = ++this.seq;
    let status: KeyStatus;
    try {
      status = await keysApi.me();
    } catch (e) {
      if (seq !== this.seq) return;
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) this.set({ status: 'off' });
      else if (this.state.status === 'loading') this.set({ status: this.member ? 'ready' : 'locked' });
      return;
    }
    if (seq !== this.seq || this.memberId === null) return;
    this.pgPublic = status.pgKey;
    const base = { admin: status.admin, pgKeyId: status.pgKey?.keyId ?? null };
    if (!status.memberKey) {
      this.member = null;
      this.pg = null;
      this.set({ ...base, status: 'no-key', memberKeyId: null, pg: status.admin ? 'waiting' : 'none' });
      return;
    }
    if (!this.member || this.member.keyId !== status.memberKey.keyId) {
      const stored = await idbGet<StoredKey>(IDB_KEY).catch(() => undefined);
      const fits = stored && stored.memberId === this.memberId && stored.keyId === status.memberKey.keyId && stored.privateKey instanceof CryptoKey;
      this.member = fits ? stored : null;
    }
    if (!this.member) {
      this.pg = null;
      this.set({ ...base, status: 'locked', memberKeyId: status.memberKey.keyId, pg: status.admin ? 'waiting' : 'none' });
      return;
    }
    const pg = await this.loadPg(status);
    if (seq !== this.seq) return;
    const changed = this.state.status !== 'ready' || this.state.pg !== pg;
    this.set({ ...base, status: 'ready', memberKeyId: this.member.keyId, pg, version: this.state.version + (changed ? 1 : 0) });
  }

  private async loadPg(status: KeyStatus): Promise<PgAccess> {
    if (!status.admin) {
      this.pg = null;
      return 'none';
    }
    if (!status.pgKey) {
      this.pg = null;
      return 'no-key';
    }
    if (!status.grant || !this.member) {
      this.pg = null;
      return 'waiting';
    }
    if (this.pg?.keyId === status.pgKey.keyId) return 'ready';
    try {
      const d = await unwrapSecret(status.grant, this.member.privateKey);
      await this.adoptPgScalar(d, status.pgKey);
      return 'ready';
    } catch {
      // A grant that does not open (should not happen): behave as if none arrived yet.
      this.pg = null;
      return 'waiting';
    }
  }

  private async adoptPgScalar(d: Uint8Array, ref: PublicKeyRef): Promise<void> {
    const privateKey = await importPrivate(d, ref.publicKey, false);
    if (!(await keyMatches(privateKey, ref.publicKey))) throw new KeyError('wrong-code');
    this.pg = { ...ref, privateKey, d };
  }

  private async remember(memberId: number, publicKey: string, d: Uint8Array): Promise<void> {
    const privateKey = await importPrivate(d, publicKey, false);
    const stored: StoredKey = { memberId, keyId: await keyId(publicKey), publicKey, privateKey };
    this.memberId = memberId;
    this.member = stored;
    // Private windows may refuse IndexedDB: the key then lives for this page only.
    await idbSet(IDB_KEY, stored).catch(() => undefined);
  }

  // ------------------------------------------------------------------ entry points

  /** Sign-in: unwraps the member key with the password the user just typed. */
  async unlockRecord(memberId: number, password: string, record: MemberKeyRecord): Promise<void> {
    const d = await guard(() => passwordUnwrap(record.privateWrap, password), 'wrong-password');
    await guard(() => this.remember(memberId, record.publicKey, d));
  }

  /** The "locked" state: the session is valid but this browser lost the key (reload in a private window...). */
  async unlockWithPassword(password: string): Promise<void> {
    if (this.memberId === null) throw new KeyError('locked');
    const status = await keysApi.me();
    if (!status.memberKey) throw new KeyError('locked');
    await this.unlockRecord(this.memberId, password, status.memberKey);
    await this.refresh();
  }

  /** The "no-key" state: makes the member's first key and wraps it with their password. */
  async createKeyWithPassword(password: string): Promise<void> {
    if (this.memberId === null) throw new KeyError('locked');
    const memberId = this.memberId;
    const fresh = await guard(() => generateKeyPair());
    const privateWrap = await guard(() => passwordWrap(fresh.d, password));
    await keysApi.createMine({ publicKey: fresh.publicKey, privateWrap });
    await guard(() => this.remember(memberId, fresh.publicKey, fresh.d));
    await this.refresh();
  }

  /** Join / signup: the browser just made this key pair and the server accepted it. */
  async adoptFresh(memberId: number, fresh: FreshKeyPair): Promise<void> {
    await guard(() => this.remember(memberId, fresh.publicKey, fresh.d));
  }

  /** Recovery: makes a PG scalar (from the recovery code) the session's PG key. */
  async adoptRecoveredPg(d: Uint8Array): Promise<PgKey> {
    if (!this.pgPublic) throw new KeyError('no-pg-key');
    await guard(() => this.adoptPgScalar(d, this.pgPublic as PublicKeyRef), 'wrong-code');
    return this.pg as PgKey;
  }

  /** Sign-out: forget everything, including the cached member key. */
  async clear(): Promise<void> {
    this.seq++;
    this.forget();
    this.set({ ...INITIAL, version: this.state.version + 1 });
    await idbDel(IDB_KEY).catch(() => undefined);
  }

  // ------------------------------------------------------------------ keys for the crypto helpers

  memberKey(): MemberKey {
    if (!this.member) throw new KeyError('locked');
    return { keyId: this.member.keyId, publicKey: this.member.publicKey, privateKey: this.member.privateKey };
  }

  hasMemberKey(): boolean {
    return this.member !== null;
  }

  /** The PG public key: any member encrypts files to it, admins encrypt PII to it. */
  pgPublicKey(): PublicKeyRef {
    if (!this.pgPublic) throw new KeyError('no-pg-key');
    return this.pgPublic;
  }

  pgKey(): PgKey {
    if (!this.pgPublic) throw new KeyError('no-pg-key');
    if (!this.pg) throw new KeyError('no-access');
    return this.pg;
  }

  hasPgKey(): boolean {
    return this.pg !== null;
  }
}

export const vault = new Vault();
