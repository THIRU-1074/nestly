package dev.thiru.nestly.features.keys;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.crypto.E2e;
import dev.thiru.nestly.crypto.E2e.KeyWrap;
import dev.thiru.nestly.crypto.E2e.PasswordWrap;
import dev.thiru.nestly.features.keys.Keys.MemberKey;
import dev.thiru.nestly.features.keys.Keys.NewMemberKey;
import dev.thiru.nestly.features.keys.Keys.NewPgKey;
import dev.thiru.nestly.features.keys.Keys.PublicKeyRef;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import dev.thiru.nestly.web.Role;
import in.jolt.Router;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.util.List;
import java.util.Map;

/**
 * /api/keys: key status, the background "key maintenance" work list and its endpoints (PG-key
 * grants, PII wraps), the PG's recovery wrap, and PG-key setup for a PG that has none. The server
 * only moves wrapped keys around: it checks who may write which wrap and that each wrap targets the
 * recipient's current key, never what is inside. The platform admin is not a PG member and gets
 * 403 on all of it.
 */
public final class KeyRoutes {
    /** Mirrors KeyStatus in types.ts. */
    public record KeyStatus(MemberKey memberKey, PublicKeyRef pgKey, KeyWrap grant, boolean admin) {}

    public record PendingGrant(MemberPublic member, PublicKeyRef key) {}

    public record PendingPii(long memberId, PublicKeyRef key, KeyWrap pgWrap) {}

    public record PendingDm(long channelId, int gen, long memberId, PublicKeyRef key, KeyWrap myWrap) {}

    /** Mirrors MaintenanceTodo in types.ts. */
    public record MaintenanceTodo(List<PendingGrant> grants, List<PendingPii> pii, List<PendingDm> dms) {}

    public record WrapReq(Long memberId, String memberKeyId, KeyWrap wrap) {}

    public record RecoveryReq(PasswordWrap recoveryWrap) {}

    /** Mirrors RecoveryInfo in types.ts. */
    public record RecoveryInfo(PublicKeyRef pgKey, PasswordWrap recoveryWrap, String recoveryAt) {}

    public record AdminAccess(MemberPublic member, String keyId, String access) {}

    /** Mirrors KeyOverview in types.ts. */
    public record KeyOverview(
            PublicKeyRef pgKey, String recoveryAt, boolean youHaveAccess, List<AdminAccess> admins, int piiRecords,
            int piiAwaitingMember) {}

    private static final int LIMIT = 200;

    private final Deps deps;
    private final Keys keys;

    public KeyRoutes(Deps deps, Keys keys) {
        this.deps = deps;
        this.keys = keys;
    }

    KeyStatus status(Sql sql, Ctx ctx) {
        MemberKey mine = keys.memberKey(sql, ctx.memberId()).orElse(null);
        KeyWrap grant = ctx.isPgAdmin() ? keys.currentGrant(sql, ctx.pgId(), ctx.memberId()).orElse(null) : null;
        return new KeyStatus(mine, keys.pgKey(sql, ctx.pgId()).orElse(null), grant, ctx.isPgAdmin());
    }

    private boolean hasAccess(Sql sql, Ctx ctx) {
        return ctx.isPgAdmin() && keys.currentGrant(sql, ctx.pgId(), ctx.memberId()).isPresent();
    }

    public void register(Router r) {
        r.get("/keys/me", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(status(deps.db(), ctx));
        });

        // First key of a member who has none yet (a member created before encryption existed).
        r.put("/keys/me", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            NewMemberKey in = Http.body(req, NewMemberKey.class);
            Http.Validation v = Http.Validation.start();
            Keys.checkNewMemberKey(v, "memberKey", in);
            v.validate();
            KeyStatus out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                if (keys.memberKey(sql, ctx.memberId()).isPresent()) {
                    throw ApiError.conflict("CONFLICT", "You already have a key; change it with your password");
                }
                keys.putMemberKey(sql, ctx.pgId(), ctx.memberId(), in);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "MEMBER_KEY_CREATED", "");
                return status(sql, ctx);
            });
            res.json(out);
        });

        r.get("/keys/maintenance", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            Sql sql = deps.db();
            boolean admin = hasAccess(sql, ctx);
            res.json(new MaintenanceTodo(
                    admin ? pendingGrants(sql, ctx.pgId()) : List.of(),
                    admin ? pendingPii(sql, ctx.pgId()) : List.of(),
                    pendingDms(sql, ctx)));
        });

        r.post("/keys/grants", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            WrapReq in = Http.body(req, WrapReq.class);
            Http.Validation.start().check(in.memberId() != null, "memberId", "is required").validate();
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                PublicKeyRef pg = keys.pgKey(sql, ctx.pgId())
                        .orElseThrow(() -> ApiError.conflict("INVALID_STATE", "This PG has no encryption key yet"));
                record Target(String code, String role, String status) {}
                Target t = sql.queryOne("SELECT member_code, role, status FROM members WHERE id = ? AND pg_id = ?",
                                rs -> new Target(rs.getString(1), rs.getString(2), rs.getString(3)), in.memberId(), ctx.pgId())
                        .orElseThrow(() -> ApiError.notFound("Member"));
                boolean self = in.memberId() == ctx.memberId();
                if (self && ctx.role() != Role.PG_OWNER) {
                    throw ApiError.forbidden("Only the owner can restore their own access, with the recovery code");
                }
                if (!self && !hasAccess(sql, ctx)) {
                    throw ApiError.forbidden("Your own access to the PG key is not set up yet");
                }
                if (!"ACTIVE".equals(t.status()) || !List.of("PG_OWNER", "PG_MANAGER").contains(t.role())) {
                    throw ApiError.conflict("INVALID_STATE", "Only active owners and managers get the PG key");
                }
                PublicKeyRef target = keys.memberPublicKey(sql, ctx.pgId(), in.memberId()).orElseThrow(Keys::staleKey);
                if (!target.keyId().equals(in.memberKeyId())) {
                    throw Keys.staleKey();
                }
                Http.Validation v = Http.Validation.start();
                Keys.checkWrapTo(v, "wrap", in.wrap(), target.keyId());
                v.validate();
                keys.putGrant(sql, ctx.pgId(), in.memberId(), target.keyId(), in.wrap(), ctx.memberId());
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), self ? "PG_KEY_RESTORED" : "PG_KEY_GRANTED",
                        t.code() + " (PG key " + pg.keyId().substring(0, 8) + ")");
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        r.post("/keys/pii-wraps", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            WrapReq in = Http.body(req, WrapReq.class);
            Http.Validation.start().check(in.memberId() != null, "memberId", "is required").validate();
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                if (!hasAccess(sql, ctx)) {
                    throw ApiError.forbidden("Your own access to the PG key is not set up yet");
                }
                boolean exists = sql.queryOne("SELECT 1 FROM member_pii WHERE pg_id = ? AND member_id = ?",
                                rs -> rs.getInt(1), ctx.pgId(), in.memberId())
                        .isPresent();
                if (!exists) {
                    throw ApiError.notFound("Private details");
                }
                PublicKeyRef target = keys.memberPublicKey(sql, ctx.pgId(), in.memberId()).orElseThrow(Keys::staleKey);
                if (!target.keyId().equals(in.memberKeyId())) {
                    throw Keys.staleKey();
                }
                Http.Validation v = Http.Validation.start();
                Keys.checkWrapTo(v, "wrap", in.wrap(), target.keyId());
                v.validate();
                sql.update("UPDATE member_pii SET member_key_id = ?, member_wrap = ? WHERE pg_id = ? AND member_id = ?",
                        target.keyId(), keys.json(in.wrap()), ctx.pgId(), in.memberId());
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        r.get("/keys/overview", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            Sql sql = deps.db();
            String recoveryAt = sql.queryOne("SELECT recovery_at FROM pg_keys WHERE pg_id = ?", rs -> rs.getString(1), ctx.pgId())
                    .orElse(null);
            record Row(long id, String keyId, String grantKeyId) {}
            List<Row> rows = sql.query(
                    "SELECT m.id, k.key_id, g.member_key_id FROM members m"
                            + " LEFT JOIN member_keys k ON k.member_id = m.id"
                            + " LEFT JOIN pg_key_grants g ON g.member_id = m.id AND g.pg_id = m.pg_id"
                            + " WHERE m.pg_id = ? AND m.status = 'ACTIVE' AND m.role IN ('PG_OWNER','PG_MANAGER') ORDER BY m.id",
                    rs -> new Row(rs.getLong(1), rs.getString(2), rs.getString(3)), ctx.pgId());
            Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
            List<AdminAccess> admins = rows.stream()
                    .map(x -> new AdminAccess(members.get(x.id()), x.keyId(),
                            x.keyId() == null ? "NO_KEY" : x.keyId().equals(x.grantKeyId()) ? "GRANTED" : "PENDING"))
                    .toList();
            int total = sql.queryOne("SELECT COUNT(*) FROM member_pii WHERE pg_id = ?", rs -> rs.getInt(1), ctx.pgId()).orElse(0);
            int awaiting = sql.queryOne(
                            "SELECT COUNT(*) FROM member_pii p JOIN member_keys k ON k.member_id = p.member_id"
                                    + " WHERE p.pg_id = ? AND (p.member_key_id IS NULL OR p.member_key_id <> k.key_id)",
                            rs -> rs.getInt(1), ctx.pgId())
                    .orElse(0);
            res.json(new KeyOverview(keys.pgKey(sql, ctx.pgId()).orElse(null), recoveryAt, hasAccess(sql, ctx), admins, total, awaiting));
        });

        r.get("/keys/recovery", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.PG_OWNER);
            Sql sql = deps.db();
            RecoveryInfo out = sql.queryOne(
                            "SELECT key_id, public_key, recovery_wrap, recovery_at FROM pg_keys WHERE pg_id = ?",
                            rs -> new RecoveryInfo(new PublicKeyRef(rs.getString(1), rs.getString(2)),
                                    deps.fromJson(rs.getString(3), PasswordWrap.class), rs.getString(4)),
                            ctx.pgId())
                    .orElseThrow(() -> ApiError.notFound("PG key"));
            res.json(out);
        });

        r.put("/keys/recovery", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.PG_OWNER);
            RecoveryReq in = Http.body(req, RecoveryReq.class);
            Http.Validation.start()
                    .check(E2e.validPasswordWrap(in.recoveryWrap()), "recoveryWrap", "must be a PBKDF2-SHA256 wrap")
                    .validate();
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                if (!hasAccess(sql, ctx)) {
                    throw ApiError.forbidden("Unlock the PG key first: your access is not set up");
                }
                int n = sql.update("UPDATE pg_keys SET recovery_wrap = ?, recovery_at = ? WHERE pg_id = ?",
                        keys.json(in.recoveryWrap()), deps.nowText(), ctx.pgId());
                if (n == 0) {
                    throw ApiError.notFound("PG key");
                }
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "RECOVERY_CODE_ROTATED", "");
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        // A PG created before end-to-end encryption existed: the owner's browser makes its key.
        r.post("/keys/pg", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.PG_OWNER);
            NewPgKey in = Http.body(req, NewPgKey.class);
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                if (keys.pgKey(sql, ctx.pgId()).isPresent()) {
                    throw ApiError.conflict("CONFLICT", "This PG already has an encryption key");
                }
                MemberKey mine = keys.memberKey(sql, ctx.memberId())
                        .orElseThrow(() -> ApiError.conflict("INVALID_STATE", "Set up your own key first"));
                Http.Validation v = Http.Validation.start();
                Keys.checkNewPgKey(v, "pgKey", in, mine.keyId());
                v.validate();
                keys.createPgKey(sql, ctx.pgId(), ctx.memberId(), mine.keyId(), in);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "PG_KEY_CREATED", "");
                return null;
            });
            res.status(201).json(status(deps.db(), ctx));
        });
    }

    private List<PendingGrant> pendingGrants(Sql sql, long pgId) {
        record Row(long id, String keyId, String pub) {}
        List<Row> rows = sql.query(
                "SELECT m.id, k.key_id, k.public_key FROM members m JOIN member_keys k ON k.member_id = m.id"
                        + " WHERE m.pg_id = ? AND m.status = 'ACTIVE' AND m.role IN ('PG_OWNER','PG_MANAGER')"
                        + " AND NOT EXISTS (SELECT 1 FROM pg_key_grants g WHERE g.pg_id = m.pg_id AND g.member_id = m.id"
                        + "   AND g.member_key_id = k.key_id) ORDER BY m.id LIMIT " + LIMIT,
                rs -> new Row(rs.getLong(1), rs.getString(2), rs.getString(3)), pgId);
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        return rows.stream().map(x -> new PendingGrant(members.get(x.id()), new PublicKeyRef(x.keyId(), x.pub()))).toList();
    }

    private List<PendingPii> pendingPii(Sql sql, long pgId) {
        return sql.query(
                "SELECT p.member_id, k.key_id, k.public_key, p.pg_wrap FROM member_pii p"
                        + " JOIN member_keys k ON k.member_id = p.member_id"
                        + " JOIN members m ON m.id = p.member_id AND m.status <> 'INACTIVE'"
                        + " JOIN pg_keys pk ON pk.pg_id = p.pg_id AND pk.key_id = p.pg_key_id"
                        + " WHERE p.pg_id = ? AND (p.member_key_id IS NULL OR p.member_key_id <> k.key_id)"
                        + " ORDER BY p.member_id LIMIT " + LIMIT,
                rs -> new PendingPii(rs.getLong(1), new PublicKeyRef(rs.getString(2), rs.getString(3)), keys.wrapOf(rs.getString(4))),
                pgId);
    }

    /**
     * DM channel keys the caller holds (for their current key) that the other participant lacks for
     * theirs: after a re-key (new invite), the other side's browser re-wraps the channel key.
     */
    private List<PendingDm> pendingDms(Sql sql, Ctx ctx) {
        return sql.query(
                "SELECT d.channel_id, d.gen, cm.member_id, pk.key_id, pk.public_key, d.wrap FROM chat_dm_keys d"
                        + " JOIN chat_channels c ON c.id = d.channel_id AND c.pg_id = ? AND c.kind = 'DM'"
                        + " JOIN member_keys mk ON mk.member_id = d.member_id AND mk.key_id = d.member_key_id"
                        + " JOIN chat_members cm ON cm.channel_id = d.channel_id AND cm.member_id <> d.member_id"
                        + " JOIN members pm ON pm.id = cm.member_id AND pm.status = 'ACTIVE' AND pm.pg_id = c.pg_id"
                        + " JOIN member_keys pk ON pk.member_id = cm.member_id"
                        + " WHERE d.member_id = ? AND NOT EXISTS (SELECT 1 FROM chat_dm_keys x WHERE x.channel_id = d.channel_id"
                        + "   AND x.gen = d.gen AND x.member_id = cm.member_id AND x.member_key_id = pk.key_id)"
                        + " ORDER BY d.channel_id, d.gen LIMIT " + LIMIT,
                rs -> new PendingDm(rs.getLong(1), rs.getInt(2), rs.getLong(3), new PublicKeyRef(rs.getString(4), rs.getString(5)),
                        keys.wrapOf(rs.getString(6))),
                ctx.pgId(), ctx.memberId());
    }
}
