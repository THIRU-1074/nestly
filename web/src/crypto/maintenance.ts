// Background "key maintenance", run by every signed-in browser after sign-in (and on the Members
// and Security pages). What the server lists, this browser fixes with the keys it holds:
//   - owners/managers holding the PG key: grant it to managers (or owners) whose key is new;
//     wrap PII content keys to members who joined after their record was created (or re-keyed);
//   - everyone: re-wrap DM channel keys for a participant whose member key changed.
// The server checks that each wrap targets the recipient's current key, but cannot see inside.
import { api } from '../api/client';
import { keysApi } from '../api/keys';
import { rewrapFor } from './dm';
import { unwrapSecret, wrapSecret } from './envelope';
import { vault } from './vault';

let running: Promise<number> | null = null;

/** Runs one maintenance pass (shared if one is already running). Resolves to the number of fixes. */
export function runKeyMaintenance(): Promise<number> {
  if (!running) {
    running = pass()
      .catch(() => 0)
      .finally(() => {
        running = null;
      });
  }
  return running;
}

async function pass(): Promise<number> {
  if (vault.snapshot().status !== 'ready') return 0;
  const todo = await keysApi.maintenance();
  let fixed = 0;
  const attempt = async (fn: () => Promise<void>) => {
    try {
      await fn();
      fixed++;
    } catch {
      // One item failing (a key changed meanwhile) must not stop the rest; the next pass retries.
    }
  };
  if (vault.hasPgKey()) {
    const pg = vault.pgKey();
    for (const g of todo.grants) {
      await attempt(async () => {
        const wrap = await wrapSecret(pg.d, g.key.publicKey);
        await keysApi.grant({ memberId: g.member.id, memberKeyId: g.key.keyId, wrap });
      });
    }
    for (const p of todo.pii) {
      await attempt(async () => {
        const content = await unwrapSecret(p.pgWrap, pg.privateKey);
        const wrap = await wrapSecret(content, p.key.publicKey);
        await keysApi.wrapPii({ memberId: p.memberId, memberKeyId: p.key.keyId, wrap });
      });
    }
  }
  if (vault.hasMemberKey()) {
    const me = vault.memberKey();
    for (const d of todo.dms) {
      await attempt(async () => {
        const wrap = await rewrapFor(me.privateKey, d);
        await api.post(`/api/chat/channels/${d.channelId}/keys`, {
          gen: d.gen,
          wraps: [{ memberId: d.memberId, memberKeyId: d.key.keyId, wrap }],
        });
      });
    }
  }
  if (fixed > 0) vault.bump();
  return fixed;
}
