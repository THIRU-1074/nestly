package dev.thiru.nestly.features.auth;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Role;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.LongConsumer;

/**
 * One active device per member. A sign-in from an unknown key opens a PENDING request that an
 * approver (see {@link #approverRole}) must accept; accepting revokes the old device and ends its
 * sessions.
 */
public final class Devices {
    /** A rejected key may not re-request for this long, so a rejection is not instantly undone. */
    static final Duration REJECT_COOLDOWN = Duration.ofHours(12);

    public record DeviceRequest(
            long id, MemberPublic member, String label, String status, String createdAt, String decidedAt) {}

    /** Outcome of a sign-in attempt from a verified key. */
    public sealed interface Binding {
        record Active(long deviceId) implements Binding {}

        record Pending(long requestId, String label) implements Binding {}

        record Rejected() implements Binding {}
    }

    private final Deps deps;
    private SessionKiller sessions = memberId -> {};
    private final List<LongConsumer> sessionListeners = new CopyOnWriteArrayList<>();

    /** Ends every refresh-token family of a member (wired to RefreshTokens.revokeAll). */
    public interface SessionKiller {
        void endAll(long memberId);
    }

    public Devices(Deps deps) {
        this.deps = deps;
    }

    public void sessionKiller(SessionKiller killer) {
        this.sessions = killer;
    }

    /**
     * Also called with the member id whenever a member's sessions are ended (device approved or
     * reset, member deactivated or re-invited), e.g. to close live chat streams at once.
     */
    public void onSessionsEnded(LongConsumer listener) {
        sessionListeners.add(listener);
    }

    /** Active device id of a member, if any. */
    public Optional<Long> activeDevice(Sql sql, long memberId) {
        return sql.queryOne(
                "SELECT id FROM devices WHERE member_id = ? AND status = 'ACTIVE'",
                rs -> rs.getLong(1),
                memberId);
    }

    public Optional<String> activeLabel(Sql sql, long memberId) {
        return sql.queryOne(
                "SELECT label FROM devices WHERE member_id = ? AND status = 'ACTIVE'",
                rs -> rs.getString(1),
                memberId);
    }

    /**
     * Decides a sign-in: the known active key passes; with no active device (first sign-in, or after
     * an admin reset) the key is bound at once; otherwise a pending request is opened or reused.
     * Runs in its own transaction so a pending request survives the 403 the caller throws.
     */
    public Binding bind(long pgId, long memberId, DeviceProof.Verified key) {
        return deps.db().inTransaction(TxMode.IMMEDIATE, sql -> bindIn(sql, pgId, memberId, key, false));
    }

    /** Binds {@code key} as the only active device (join / signup / first sign-in). */
    public long bindFresh(Sql sql, long pgId, long memberId, DeviceProof.Verified key) {
        Binding b = bindIn(sql, pgId, memberId, key, true);
        return ((Binding.Active) b).deviceId();
    }

    private Binding bindIn(Sql sql, long pgId, long memberId, DeviceProof.Verified key, boolean replace) {
        String now = deps.nowText();
        if (replace) {
            sql.update(
                    "UPDATE devices SET status = 'REVOKED', decided_at = ? WHERE member_id = ? AND status IN ('ACTIVE','PENDING')",
                    now,
                    memberId);
        }
        record Row(long id, String fingerprint) {}
        Optional<Row> active =
                sql.queryOne(
                        "SELECT id, fingerprint FROM devices WHERE member_id = ? AND status = 'ACTIVE'",
                        rs -> new Row(rs.getLong(1), rs.getString(2)),
                        memberId);
        if (active.isPresent() && active.get().fingerprint().equals(key.fingerprint())) {
            return new Binding.Active(active.get().id());
        }
        if (active.isEmpty()) {
            // A stale pending request for the same key is superseded by the binding.
            sql.update(
                    "UPDATE devices SET status = 'REVOKED', decided_at = ? WHERE member_id = ? AND status = 'PENDING'",
                    now,
                    memberId);
            long id =
                    sql.insert(
                                    "INSERT INTO devices (pg_id, member_id, fingerprint, public_key, label, status, created_at, decided_at, activated_at)"
                                            + " VALUES (?,?,?,?,?,'ACTIVE',?,?,?)",
                                    pgId,
                                    memberId,
                                    key.fingerprint(),
                                    key.publicKey(),
                                    key.label(),
                                    now,
                                    now,
                                    now)
                            .orElseThrow();
            return new Binding.Active(id);
        }
        Optional<Long> pending =
                sql.queryOne(
                        "SELECT id FROM devices WHERE member_id = ? AND fingerprint = ? AND status = 'PENDING'",
                        rs -> rs.getLong(1),
                        memberId,
                        key.fingerprint());
        if (pending.isPresent()) {
            return new Binding.Pending(pending.get(), key.label());
        }
        Optional<String> rejectedAt =
                sql.queryOne(
                        "SELECT decided_at FROM devices WHERE member_id = ? AND fingerprint = ? AND status = 'REJECTED'"
                                + " ORDER BY id DESC LIMIT 1",
                        rs -> rs.getString(1),
                        memberId,
                        key.fingerprint());
        if (rejectedAt.isPresent()
                && Instant.parse(rejectedAt.get()).plus(REJECT_COOLDOWN).isAfter(deps.now())) {
            return new Binding.Rejected();
        }
        // One open request per member: a newer device replaces an older pending one.
        sql.update(
                "UPDATE devices SET status = 'REVOKED', decided_at = ? WHERE member_id = ? AND status = 'PENDING'",
                now,
                memberId);
        long id =
                sql.insert(
                                "INSERT INTO devices (pg_id, member_id, fingerprint, public_key, label, status, created_at)"
                                        + " VALUES (?,?,?,?,?,'PENDING',?)",
                                pgId,
                                memberId,
                                key.fingerprint(),
                                key.publicKey(),
                                key.label(),
                                now)
                        .orElseThrow();
        deps.audit().log(sql, pgId, memberId, "DEVICE_REQUESTED", key.label());
        return new Binding.Pending(id, key.label());
    }

    /** Who may approve a device request of a member with {@code role}. */
    static boolean mayApprove(Role approver, String memberRole) {
        return switch (memberRole) {
            case "PG_OWNER" -> approver == Role.PLATFORM_ADMIN;
            case "PG_MANAGER" -> approver == Role.PG_OWNER;
            default -> approver == Role.PG_OWNER || approver == Role.PG_MANAGER;
        };
    }

    private static final String REQUEST_SELECT =
            "SELECT d.id, d.pg_id, d.member_id, d.label, d.status, d.created_at, d.decided_at, m.role, d.activated_at"
                    + " FROM devices d JOIN members m ON m.id = d.member_id";

    private record Raw(
            long id, long pgId, long memberId, String label, String status, String createdAt, String decidedAt, String role,
            String activatedAt) {}

    private static Raw raw(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Raw(
                rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4), rs.getString(5),
                rs.getString(6), rs.getString(7), rs.getString(8), rs.getString(9));
    }

    private DeviceRequest view(Sql sql, Raw r) {
        MemberPublic m = deps.members().find(sql, r.pgId(), r.memberId()).orElseThrow();
        return new DeviceRequest(
                r.id(), m, r.label(), viewStatus(r.status(), r.activatedAt() != null), r.createdAt(), r.decidedAt());
    }

    /**
     * The contract has PENDING/APPROVED/REJECTED only. A REVOKED device that was once active (bound
     * or approved, so {@code activated_at} is set) was approved; one that never was (a pending
     * request superseded by a newer one or wiped by a reset) presents as REJECTED.
     */
    static String viewStatus(String s, boolean wasActive) {
        return switch (s) {
            case "ACTIVE" -> "APPROVED";
            case "REVOKED" -> wasActive ? "APPROVED" : "REJECTED";
            default -> s;
        };
    }

    /** SQL condition (on alias d) matching rows that {@link #viewStatus} presents as {@code status}. */
    private static String statusFilter(String status) {
        return switch (status) {
            case "PENDING" -> " AND d.status = 'PENDING'";
            case "APPROVED" -> " AND (d.status = 'ACTIVE' OR (d.status = 'REVOKED' AND d.activated_at IS NOT NULL))";
            case "REJECTED" -> " AND (d.status = 'REJECTED' OR (d.status = 'REVOKED' AND d.activated_at IS NULL))";
            default -> "";
        };
    }

    /**
     * Requests the caller may decide, newest first: PG admins see their PG (owner: residents,
     * kitchen and managers; manager: residents and kitchen); the platform admin sees owners.
     * {@code status} PENDING, APPROVED or REJECTED filters by the presented status; null, blank or
     * ALL returns every status.
     */
    public List<DeviceRequest> list(Ctx ctx, String status) {
        Sql sql = deps.db();
        String st = status == null || status.isBlank() ? "ALL" : status.strip().toUpperCase(java.util.Locale.ROOT);
        if (!List.of("ALL", "PENDING", "APPROVED", "REJECTED").contains(st)) {
            throw new ApiError(422, null, "Validation failed",
                    java.util.Map.of("status", "must be PENDING, APPROVED, REJECTED or ALL"));
        }
        StringBuilder where = new StringBuilder(" WHERE");
        List<Object> args = new ArrayList<>();
        if (ctx.isPlatformAdmin()) {
            where.append(" m.role = 'PG_OWNER'");
        } else {
            ctx.requirePgAdmin();
            where.append(" d.pg_id = ?");
            args.add(ctx.pgId());
            where.append(ctx.role() == Role.PG_OWNER
                    ? " AND m.role IN ('RESIDENT','KITCHEN_STAFF','PG_MANAGER')"
                    : " AND m.role IN ('RESIDENT','KITCHEN_STAFF')");
        }
        where.append(statusFilter(st));
        List<Raw> rows = sql.query(
                REQUEST_SELECT + where + " ORDER BY d.id DESC LIMIT 200", Devices::raw, args.toArray());
        return rows.stream()
                .filter(r -> mayApprove(ctx.role(), r.role()))
                .map(r -> view(sql, r))
                .toList();
    }

    public DeviceRequest decide(Ctx ctx, long requestId, boolean approve) {
        DeviceRequest out =
                deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                    Raw r = ctx.isPlatformAdmin()
                            ? sql.queryOne(REQUEST_SELECT + " WHERE d.id = ?", Devices::raw, requestId)
                                    .orElseThrow(() -> ApiError.notFound("Device request"))
                            : sql.queryOne(REQUEST_SELECT + " WHERE d.id = ? AND d.pg_id = ?", Devices::raw, requestId, ctx.pgId())
                                    .orElseThrow(() -> ApiError.notFound("Device request"));
                    if (!mayApprove(ctx.role(), r.role())) {
                        throw ApiError.forbidden(
                                r.role().equals("PG_MANAGER")
                                        ? "Only the PG owner can approve a manager's device"
                                        : r.role().equals("PG_OWNER")
                                                ? "Only the platform admin can approve an owner's device"
                                                : "You cannot approve this device");
                    }
                    if (!r.status().equals("PENDING")) {
                        throw ApiError.conflict("INVALID_STATE", "This request was already decided");
                    }
                    String now = deps.nowText();
                    if (approve) {
                        sql.update(
                                "UPDATE devices SET status = 'REVOKED', decided_at = ? WHERE member_id = ? AND status = 'ACTIVE'",
                                now,
                                r.memberId());
                    }
                    sql.update(
                            "UPDATE devices SET status = ?, decided_at = ?, decided_by = ?, activated_at = ? WHERE id = ?",
                            approve ? "ACTIVE" : "REJECTED",
                            now,
                            ctx.memberId() == 0 ? null : ctx.memberId(),
                            approve ? now : null,
                            requestId);
                    deps.audit().log(
                            sql,
                            r.pgId(),
                            ctx.memberId(),
                            approve ? "DEVICE_APPROVED" : "DEVICE_REJECTED",
                            "member " + r.memberId() + ": " + r.label());
                    Raw updated = sql.queryOne(REQUEST_SELECT + " WHERE d.id = ?", Devices::raw, requestId).orElseThrow();
                    return view(sql, updated);
                });
        if (approve) {
            endSessions(out.member().id());
        }
        return out;
    }

    /** Admin reset: revokes every device; the member's next sign-in binds a fresh one. */
    public void reset(Sql sql, long pgId, long actorId, long memberId) {
        sql.update(
                "UPDATE devices SET status = 'REVOKED', decided_at = ? WHERE member_id = ? AND pg_id = ? AND status IN ('ACTIVE','PENDING')",
                deps.nowText(),
                memberId,
                pgId);
        deps.audit().log(sql, pgId, actorId, "DEVICE_RESET", "member " + memberId);
    }

    /** Ends the member's refresh sessions and notifies {@link #onSessionsEnded} listeners. */
    public void endSessions(long memberId) {
        try {
            sessions.endAll(memberId);
        } finally {
            for (LongConsumer l : sessionListeners) {
                l.accept(memberId);
            }
        }
    }
}
