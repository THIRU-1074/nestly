package dev.thiru.nestly.features.keys;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.crypto.E2e;
import dev.thiru.nestly.crypto.E2e.KeyWrap;
import dev.thiru.nestly.crypto.E2e.PasswordWrap;
import dev.thiru.nestly.crypto.E2e.Sealed;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Http;
import in.jolt.db.Sql;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * Key records of members and PGs (public keys and wrapped private keys only; see {@link E2e}).
 * Shared by sign-up/join/login, members, files and chat. Every lookup is tenant-scoped by the
 * caller's pgId or by a member id that the caller already resolved inside its own PG.
 */
public final class Keys {
    /** Field names that carried plaintext PII before end-to-end encryption; requests with them are refused. */
    public static final String PLAINTEXT_PII = "must not be sent in plaintext; your browser encrypts private details";

    /** Mirrors NewMemberKey in types.ts: a key pair the browser just made. */
    public record NewMemberKey(String publicKey, PasswordWrap privateWrap) {}

    /** Mirrors MemberKeyRecord in types.ts. */
    public record MemberKey(String keyId, String publicKey, PasswordWrap privateWrap) {}

    /** Mirrors PublicKeyRef in types.ts. */
    public record PublicKeyRef(String keyId, String publicKey) {}

    /** Mirrors NewPgKey in types.ts. */
    public record NewPgKey(String publicKey, PasswordWrap recoveryWrap, KeyWrap ownerGrant) {}

    /** Mirrors SealedPiiReq in types.ts: PII the browser encrypted. */
    public record SealedPiiReq(Sealed sealed, KeyWrap pgWrap, KeyWrap memberWrap) {}

    /** Mirrors SealedPii in types.ts: what the API returns (the caller picks the wrap it can open). */
    public record SealedPii(Sealed sealed, java.util.List<KeyWrap> wraps) {}

    /** PII plaintext JSON may be at most this many bytes (6 fields with their old length limits). */
    public static final int MAX_PII_BYTES = 4_096;

    private final Deps deps;

    public Keys(Deps deps) {
        this.deps = deps;
    }

    public Deps deps() {
        return deps;
    }

    String json(Object o) {
        return deps.toJson(o);
    }

    KeyWrap wrapOf(String json) {
        return json == null ? null : deps.fromJson(json, KeyWrap.class);
    }

    // ------------------------------------------------------------------ member keys

    public Optional<MemberKey> memberKey(Sql sql, long memberId) {
        return sql.queryOne(
                "SELECT key_id, public_key, private_wrap FROM member_keys WHERE member_id = ?",
                rs -> new MemberKey(rs.getString(1), rs.getString(2), deps.fromJson(rs.getString(3), PasswordWrap.class)),
                memberId);
    }

    public Optional<PublicKeyRef> memberPublicKey(Sql sql, long pgId, long memberId) {
        return sql.queryOne(
                "SELECT key_id, public_key FROM member_keys WHERE member_id = ? AND pg_id = ?",
                rs -> new PublicKeyRef(rs.getString(1), rs.getString(2)), memberId, pgId);
    }

    /** 422 unless {@code k} is a well-formed new member key. */
    public static void checkNewMemberKey(Http.Validation v, String field, NewMemberKey k) {
        v.check(k != null && E2e.validPublicKey(k.publicKey()), field + ".publicKey", "must be a P-256 public key (base64 SPKI)")
                .check(k != null && E2e.validPasswordWrap(k.privateWrap()), field + ".privateWrap", "must be a PBKDF2-SHA256 wrap of the private key");
    }

    /**
     * Stores {@code k} as the member's key (join, first sign-in, re-key). A grant made for an older
     * key is useless to the new one, so it is dropped here; PII and DM wraps for the old key are
     * re-done by another member's browser (key maintenance).
     */
    public String putMemberKey(Sql sql, long pgId, long memberId, NewMemberKey k) {
        String keyId = E2e.keyId(k.publicKey());
        sql.update(
                "INSERT INTO member_keys (member_id, pg_id, key_id, public_key, private_wrap, created_at) VALUES (?,?,?,?,?,?)"
                        + " ON CONFLICT (member_id) DO UPDATE SET key_id = excluded.key_id, public_key = excluded.public_key,"
                        + " private_wrap = excluded.private_wrap, created_at = excluded.created_at",
                memberId, pgId, keyId, k.publicKey(), json(k.privateWrap()), deps.nowText());
        sql.update("DELETE FROM pg_key_grants WHERE member_id = ? AND member_key_id <> ?", memberId, keyId);
        return keyId;
    }

    /** Re-wraps the private key under a new password (same key pair). */
    public void rewrapPrivate(Sql sql, long memberId, PasswordWrap wrap) {
        sql.update("UPDATE member_keys SET private_wrap = ? WHERE member_id = ?", json(wrap), memberId);
    }

    /**
     * An admin reset (new invite) forgets the member's key: the next join makes a fresh one. Their
     * grant goes too. Data wrapped only to the old key stays unreadable until re-wrapped.
     */
    public void forgetMemberKey(Sql sql, long pgId, long memberId) {
        sql.update("DELETE FROM pg_key_grants WHERE pg_id = ? AND member_id = ?", pgId, memberId);
        sql.update("DELETE FROM member_keys WHERE pg_id = ? AND member_id = ?", pgId, memberId);
    }

    // ------------------------------------------------------------------ PG keys + grants

    public Optional<PublicKeyRef> pgKey(Sql sql, long pgId) {
        return sql.queryOne(
                "SELECT key_id, public_key FROM pg_keys WHERE pg_id = ?",
                rs -> new PublicKeyRef(rs.getString(1), rs.getString(2)), pgId);
    }

    public static void checkNewPgKey(Http.Validation v, String field, NewPgKey k, String ownerKeyId) {
        v.check(k != null && E2e.validPublicKey(k.publicKey()), field + ".publicKey", "must be a P-256 public key (base64 SPKI)")
                .check(k != null && E2e.validPasswordWrap(k.recoveryWrap()), field + ".recoveryWrap", "must be a PBKDF2-SHA256 wrap")
                .check(k != null && E2e.validWrap(k.ownerGrant()) && k.ownerGrant().to().equals(ownerKeyId),
                        field + ".ownerGrant", "must wrap the PG key to your member key");
    }

    /** Creates the PG key with its recovery wrap and the owner's grant. */
    public void createPgKey(Sql sql, long pgId, long ownerId, String ownerKeyId, NewPgKey k) {
        String now = deps.nowText();
        sql.update(
                "INSERT INTO pg_keys (pg_id, key_id, public_key, recovery_wrap, created_by, created_at, recovery_at) VALUES (?,?,?,?,?,?,?)",
                pgId, E2e.keyId(k.publicKey()), k.publicKey(), json(k.recoveryWrap()), ownerId, now, now);
        putGrant(sql, pgId, ownerId, ownerKeyId, k.ownerGrant(), ownerId);
    }

    public void putGrant(Sql sql, long pgId, long memberId, String memberKeyId, KeyWrap wrap, Long grantedBy) {
        sql.update(
                "INSERT INTO pg_key_grants (pg_id, member_id, member_key_id, wrap, granted_by, created_at) VALUES (?,?,?,?,?,?)"
                        + " ON CONFLICT (pg_id, member_id) DO UPDATE SET member_key_id = excluded.member_key_id, wrap = excluded.wrap,"
                        + " granted_by = excluded.granted_by, created_at = excluded.created_at",
                pgId, memberId, memberKeyId, json(wrap), grantedBy, deps.nowText());
    }

    /** The member's grant, if it was made for the member's current key. */
    public Optional<KeyWrap> currentGrant(Sql sql, long pgId, long memberId) {
        return sql.queryOne(
                "SELECT g.wrap FROM pg_key_grants g JOIN member_keys k ON k.member_id = g.member_id AND k.key_id = g.member_key_id"
                        + " WHERE g.pg_id = ? AND g.member_id = ?",
                rs -> wrapOf(rs.getString(1)), pgId, memberId);
    }

    /** Deactivation or a role change away from owner/manager ends PG-key access (no rotation in v1). */
    public void revokeGrant(Sql sql, long pgId, long memberId) {
        sql.update("DELETE FROM pg_key_grants WHERE pg_id = ? AND member_id = ?", pgId, memberId);
    }

    // ------------------------------------------------------------------ PII

    /** 422 when any plaintext PII field is present (non-null) in a request. */
    public static void rejectPlaintextPii(Http.Validation v, Map<String, Object> fields) {
        fields.forEach((name, value) -> v.check(value == null, name, PLAINTEXT_PII));
    }

    /** Builds the plaintext-field map for {@link #rejectPlaintextPii}, keeping null values. */
    public static Map<String, Object> fields(Object... nameValue) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < nameValue.length; i += 2) {
            m.put((String) nameValue[i], nameValue[i + 1]);
        }
        return m;
    }

    /**
     * Checks encrypted PII: a Sealed blob within size limits, a wrap to the PG key and, when the
     * member already has a key, optionally a wrap to it ({@code memberKeyId} null = no key yet).
     */
    public static void checkSealedPii(Http.Validation v, String field, SealedPiiReq p, String pgKeyId, String memberKeyId) {
        v.check(p != null && E2e.validSealed(p.sealed(), MAX_PII_BYTES + E2e.TAG_BYTES), field + ".sealed", "must be an encrypted blob of at most 4 KB")
                .check(p != null && E2e.validWrap(p.pgWrap()) && p.pgWrap().to().equals(pgKeyId), field + ".pgWrap", "must wrap the content key to the PG key")
                .check(p == null || p.memberWrap() == null
                                || (E2e.validWrap(p.memberWrap()) && p.memberWrap().to().equals(memberKeyId)),
                        field + ".memberWrap", "must wrap the content key to the member's current key");
    }

    public void putPii(Sql sql, long pgId, long memberId, SealedPiiReq p) {
        KeyWrap mw = p.memberWrap();
        sql.update(
                "INSERT INTO member_pii (member_id, pg_id, sealed, pg_key_id, pg_wrap, member_key_id, member_wrap, updated_at) VALUES (?,?,?,?,?,?,?,?)"
                        + " ON CONFLICT (member_id) DO UPDATE SET sealed = excluded.sealed, pg_key_id = excluded.pg_key_id,"
                        + " pg_wrap = excluded.pg_wrap, member_key_id = excluded.member_key_id, member_wrap = excluded.member_wrap,"
                        + " updated_at = excluded.updated_at",
                memberId, pgId, json(stripGen(p.sealed())), p.pgWrap().to(), json(p.pgWrap()),
                mw == null ? null : mw.to(), mw == null ? null : json(mw), deps.nowText());
    }

    /** Encrypted PII of a member as the API returns it (null when none was recorded). */
    public SealedPii pii(Sql sql, long pgId, long memberId) {
        return sql.queryOne(
                        "SELECT sealed, pg_wrap, member_wrap FROM member_pii WHERE pg_id = ? AND member_id = ?",
                        rs -> sealedPii(rs.getString(1), rs.getString(2), rs.getString(3)), pgId, memberId)
                .orElse(null);
    }

    SealedPii sealedPii(String sealed, String pgWrap, String memberWrap) {
        java.util.List<KeyWrap> wraps = new java.util.ArrayList<>();
        wraps.add(wrapOf(pgWrap));
        if (memberWrap != null) {
            wraps.add(wrapOf(memberWrap));
        }
        return new SealedPii(deps.fromJson(sealed, Sealed.class), wraps);
    }

    static Sealed stripGen(Sealed s) {
        return new Sealed(s.v(), null, s.iv(), s.ct());
    }

    /** 422 helper for a single wrap field that must target {@code expectedTo}. */
    public static void checkWrapTo(Http.Validation v, String field, KeyWrap w, String expectedTo) {
        v.check(E2e.validWrap(w) && w.to().equals(expectedTo), field, "must be a key wrap for the recipient's current key");
    }

    /** 409 helper: the target's key changed while the browser was working; it should refetch. */
    static ApiError staleKey() {
        return ApiError.conflict("CONFLICT", "That member's key changed; refresh and try again");
    }
}
