package dev.thiru.nestly.seed;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.crypto.E2e;
import dev.thiru.nestly.crypto.E2e.FileEnvelope;
import dev.thiru.nestly.crypto.E2e.KeyWrap;
import dev.thiru.nestly.features.keys.Keys;
import in.jolt.db.Sql;
import java.io.ByteArrayOutputStream;
import java.security.KeyPair;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Real end-to-end keys for the demo PGs, made server-side with the same envelope format the
 * browser uses ({@link E2e}), so the demo works end to end while the database still holds no
 * plaintext PII, file or DM. Keys live in memory only while the seed runs.
 *
 * <p><b>Demo only:</b> every demo member key is wrapped with the public demo password, under one
 * fixed salt, and each demo PG has a fixed recovery code ({@link #SRV_RECOVERY}, {@link
 * #GRN_RECOVERY}). That is fine for a public demo and never happens for a real PG: there the browser
 * makes every key, with random salts and a random recovery code shown once.
 */
final class DemoCrypto {
    /** Demo recovery code of Sunrise Residency (SRV). Demo use only. */
    static final String SRV_RECOVERY = "SRVD-EM0R-ECVR-Y000-0000-0000-0001";
    /** Demo recovery code of Green Nest (GRN). Demo use only. */
    static final String GRN_RECOVERY = "GRND-EM0R-ECVR-Y000-0000-0000-0002";

    private static final byte[] MEMBER_SALT = salt("nestly-demo/member-keys");

    private final Deps deps;
    private final Keys keys;
    private final Map<Long, String> memberSpki = new HashMap<>();
    private final Map<Long, KeyPair> pgPairs = new HashMap<>();

    DemoCrypto(Deps deps, Keys keys) {
        this.deps = deps;
        this.keys = keys;
    }

    private static byte[] salt(String label) {
        return Arrays.copyOf(E2e.sha256(E2e.utf8(label)), E2e.SALT_BYTES);
    }

    /** A member key pair wrapped with the demo password. */
    void memberKey(Sql sql, long pgId, long memberId, String password) {
        KeyPair kp = E2e.newKeyPair();
        String spki = E2e.spki(kp.getPublic());
        keys.putMemberKey(sql, pgId, memberId,
                new Keys.NewMemberKey(spki, E2e.passwordWrap(E2e.scalar(kp.getPrivate()), password, MEMBER_SALT)));
        memberSpki.put(memberId, spki);
    }

    /** Makes the PG key pair (kept in memory until {@link #finishPg}). */
    void newPg(long pgId) {
        pgPairs.put(pgId, E2e.newKeyPair());
    }

    private String pgSpki(long pgId) {
        return E2e.spki(pgPairs.get(pgId).getPublic());
    }

    /** Stores the PG key: public key, recovery wrap under {@code recoveryCode}, the owner's grant. */
    void finishPg(Sql sql, long pgId, long ownerId, String recoveryCode) {
        KeyPair pg = pgPairs.get(pgId);
        byte[] d = E2e.scalar(pg.getPrivate());
        String code = E2e.normalizeRecoveryCode(recoveryCode);
        keys.createPgKey(sql, pgId, ownerId, E2e.keyId(memberSpki.get(ownerId)), new Keys.NewPgKey(
                pgSpki(pgId), E2e.passwordWrap(d, code, salt("nestly-demo/recovery/" + code)),
                E2e.wrap(d, memberSpki.get(ownerId))));
    }

    /** Grants the PG key to a manager. */
    void grant(Sql sql, long pgId, long memberId, long grantedBy) {
        byte[] d = E2e.scalar(pgPairs.get(pgId).getPrivate());
        String spki = memberSpki.get(memberId);
        keys.putGrant(sql, pgId, memberId, E2e.keyId(spki), E2e.wrap(d, spki), grantedBy);
    }

    /** Encrypted PII wrapped to the PG key and the member's key. */
    void pii(Sql sql, long pgId, long memberId, String phone, String email, String address, String emergency, String idType,
             String idNumber) {
        Map<String, String> pii = new LinkedHashMap<>();
        pii.put("phone", phone);
        pii.put("email", email);
        pii.put("homeAddress", address);
        pii.put("emergencyContact", emergency);
        pii.put("idProofType", idType);
        pii.put("idProofNumber", idNumber);
        byte[] key = E2e.random(E2e.KEY_BYTES);
        keys.putPii(sql, pgId, memberId, new Keys.SealedPiiReq(
                E2e.seal(key, E2e.utf8(deps.toJson(pii))), E2e.wrap(key, pgSpki(pgId)), E2e.wrap(key, memberSpki.get(memberId))));
    }

    /**
     * Inserts an encrypted file: {@code [u16 header length][header JSON {type,name}][bytes]} sealed
     * with a random key, wrapped to the PG key and the uploader.
     */
    long file(Sql sql, long pgId, long uploader, String type, String name, byte[] bytes) {
        Map<String, String> head = new LinkedHashMap<>();
        head.put("type", type);
        head.put("name", name);
        byte[] header = E2e.utf8(deps.toJson(head));
        ByteArrayOutputStream plain = new ByteArrayOutputStream();
        plain.write(header.length >> 8);
        plain.write(header.length & 0xFF);
        plain.writeBytes(header);
        plain.writeBytes(bytes);
        byte[] key = E2e.random(E2e.KEY_BYTES);
        E2e.Sealed s = E2e.seal(key, plain.toByteArray());
        byte[] ct = E2e.unb64(s.ct());
        FileEnvelope env = new FileEnvelope(E2e.VERSION, s.iv(),
                List.of(E2e.wrap(key, pgSpki(pgId)), E2e.wrap(key, memberSpki.get(uploader))));
        return sql.insert(
                        "INSERT INTO files (pg_id, uploaded_by, content_type, size, data, created_at, envelope) VALUES (?,?,?,?,?,?,?)",
                        pgId, uploader, "application/vnd.nestly.sealed", ct.length, ct, deps.nowText(), deps.toJson(env))
                .orElseThrow();
    }

    /** Creates generation 1 of a DM channel key for both participants; returns the raw key. */
    byte[] dmKey(Sql sql, long channelId, long a, long b) {
        byte[] key = E2e.random(E2e.KEY_BYTES);
        for (long m : new long[] {a, b}) {
            String spki = memberSpki.get(m);
            KeyWrap w = E2e.wrap(key, spki);
            sql.update(
                    "INSERT INTO chat_dm_keys (channel_id, gen, member_id, member_key_id, wrap, created_at) VALUES (?,1,?,?,?,?)",
                    channelId, m, E2e.keyId(spki), deps.toJson(w), deps.nowText());
        }
        return key;
    }

    /** A DM body: the Sealed JSON text under channel key generation 1. */
    String dmBody(byte[] key, String text) {
        return deps.toJson(E2e.seal(key, E2e.utf8(text), 1));
    }
}
