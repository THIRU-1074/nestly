package dev.thiru.nestly.features.auth;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Role;
import in.jolt.auth.PasswordHasher;
import in.jolt.db.Sql;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

/** Account lookups shared by sign-in, token claims and GET /api/me. */
public final class Accounts {

    /** Mirrors Me in types.ts. */
    public record Me(
            long id, String memberCode, String fullName, String displayName, String role,
            Pgs.PgBrand pg, String room, String deviceLabel) {}

    record Login(long id, long pgId, String role, String status, String passwordHash, String pgStatus) {}

    private final Deps deps;
    private final Pgs pgs;
    private final Devices devices;

    public Accounts(Deps deps, Pgs pgs, Devices devices) {
        this.deps = deps;
        this.pgs = pgs;
        this.devices = devices;
    }

    Optional<Login> findLogin(Sql sql, String memberCode) {
        return sql.queryOne(
                "SELECT m.id, m.pg_id, m.role, m.status, m.password_hash, p.status FROM members m JOIN pgs p ON p.id = m.pg_id"
                        + " WHERE m.member_code = ?",
                rs -> new Login(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getString(6)),
                memberCode);
    }

    /** JWT claims for a subject, evaluated at issue and at every refresh. */
    public Map<String, Object> claims(String subject) {
        Map<String, Object> c = new HashMap<>();
        if (subject.startsWith("M:")) {
            long id = Long.parseLong(subject.substring(2));
            record Row(long pgId, String role, String status) {}
            Row r = deps.db().queryOne(
                            "SELECT pg_id, role, status FROM members WHERE id = ?",
                            rs -> new Row(rs.getLong(1), rs.getString(2), rs.getString(3)),
                            id)
                    .orElseThrow(() -> new ApiError(401, null, "Session is no longer valid"));
            if (!"ACTIVE".equals(r.status())) {
                throw new ApiError(401, "ACCOUNT_INACTIVE", "This account is not active");
            }
            long device = devices.activeDevice(deps.db(), id)
                    .orElseThrow(() -> new ApiError(401, null, "Your device was reset; sign in again"));
            c.put("pg", r.pgId());
            c.put("role", r.role());
            c.put("dev", device);
        } else {
            c.put("role", Role.PLATFORM_ADMIN.name());
        }
        return c;
    }

    /** A Ctx for a subject outside the gate (right after sign-in or refresh). */
    Ctx ctxFor(Sql sql, String subject) {
        if (subject.startsWith("P:")) {
            long id = Long.parseLong(subject.substring(2));
            String name = sql.queryOne("SELECT name FROM platform_admins WHERE id = ?", rs -> rs.getString(1), id)
                    .orElseThrow(() -> new ApiError(401, null, "Session is no longer valid"));
            return new Ctx(0, 0, Role.PLATFORM_ADMIN, name, 0);
        }
        long id = Long.parseLong(subject.substring(2));
        record Row(long pgId, String role, String name) {}
        Row r = sql.queryOne(
                        "SELECT pg_id, role, display_name FROM members WHERE id = ?",
                        rs -> new Row(rs.getLong(1), rs.getString(2), rs.getString(3)),
                        id)
                .orElseThrow(() -> new ApiError(401, null, "Session is no longer valid"));
        return new Ctx(id, r.pgId(), Role.valueOf(r.role()), r.name(), devices.activeDevice(sql, id).orElse(0L));
    }

    public Me me(Sql sql, Ctx ctx) {
        if (ctx.isPlatformAdmin()) {
            return new Me(0, "", ctx.displayName(), ctx.displayName(), Role.PLATFORM_ADMIN.name(), null, null, null);
        }
        record Row(String code, String full, String display, String role, String room) {}
        Row r = sql.queryOne(
                        "SELECT m.member_code, m.full_name, m.display_name, m.role,"
                                + " (SELECT r.label FROM allotments a JOIN rooms r ON r.id = a.room_id WHERE a.member_id = m.id AND a.to_date IS NULL)"
                                + " FROM members m WHERE m.id = ? AND m.pg_id = ?",
                        rs -> new Row(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5)),
                        ctx.memberId(), ctx.pgId())
                .orElseThrow(() -> ApiError.notFound("Member"));
        return new Me(
                ctx.memberId(), r.code(), r.full(), r.display(), r.role(),
                pgs.brand(sql, ctx.pgId()).orElse(null), r.room(),
                devices.activeLabel(sql, ctx.memberId()).orElse(null));
    }

    /** Seeds or keeps the platform admin from ADMIN_EMAIL / ADMIN_PASSWORD. */
    public boolean ensurePlatformAdmin(String email, String password) {
        Optional<Long> existing = deps.db().queryOne(
                "SELECT id FROM platform_admins WHERE email = ?", rs -> rs.getLong(1), email);
        if (existing.isPresent()) {
            return false;
        }
        deps.db().update(
                "INSERT INTO platform_admins (email, password_hash, name, created_at) VALUES (?,?,?,?)",
                email, PasswordHasher.hash(password), "Platform admin", deps.nowText());
        return true;
    }
}
