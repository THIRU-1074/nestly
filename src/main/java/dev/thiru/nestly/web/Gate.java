package dev.thiru.nestly.web;

import in.jolt.Middleware;
import in.jolt.auth.JwtAuth;
import in.jolt.db.Sql;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Authentication and tenancy for every /api route that is not public. After Jolt verifies the JWT,
 * the gate re-reads the member from the database on every request, so a deactivated member, a
 * suspended PG, a changed role or a revoked device takes effect immediately instead of when the
 * 15-minute token expires. The resulting {@link Ctx} is the only source of pgId for handlers.
 *
 * <p>Subjects: {@code M:<memberId>} for PG members, {@code P:<adminId>} for platform admins.
 */
public final class Gate {

    /** Paths reachable without a bearer token (exact or prefix with trailing slash). */
    static final Set<String> PUBLIC_PREFIXES =
            Set.of("/api/health", "/api/auth/", "/api/public/", "/api/chat/stream");

    private Gate() {}

    public static boolean isPublic(String path) {
        for (String p : PUBLIC_PREFIXES) {
            if (p.endsWith("/") ? path.startsWith(p) : path.equals(p)) {
                return true;
            }
        }
        return false;
    }

    public static Middleware middleware(JwtAuth jwt, Sql db) {
        Middleware verify = jwt.middleware();
        return (req, res, next) -> {
            if (isPublic(req.path())) {
                next.run();
                return;
            }
            verify.handle(
                    req,
                    res,
                    () -> {
                        String sub = String.valueOf(req.attr("user"));
                        @SuppressWarnings("unchecked")
                        Map<String, Object> claims = (Map<String, Object>) req.attr("claims");
                        req.attr(Ctx.ATTR, resolve(db, sub, claims));
                        next.run();
                    });
        };
    }

    static Ctx resolve(Sql db, String sub, Map<String, Object> claims) {
        if (sub.startsWith("P:")) {
            long id = parse(sub.substring(2));
            String name =
                    db.queryOne("SELECT name FROM platform_admins WHERE id = ?", rs -> rs.getString(1), id)
                            .orElseThrow(Gate::ended);
            return new Ctx(0, 0, Role.PLATFORM_ADMIN, name, 0);
        }
        if (!sub.startsWith("M:")) {
            throw ended();
        }
        long memberId = parse(sub.substring(2));
        long tokenDevice = claims == null ? 0 : number(claims.get("dev"));
        record Row(long pgId, String role, String status, String name, String pgStatus, Long device) {}
        Optional<Row> row =
                db.queryOne(
                        "SELECT m.pg_id, m.role, m.status, m.display_name, p.status,"
                                + " (SELECT d.id FROM devices d WHERE d.member_id = m.id AND d.status = 'ACTIVE')"
                                + " FROM members m JOIN pgs p ON p.id = m.pg_id WHERE m.id = ?",
                        rs -> new Row(
                                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4),
                                rs.getString(5), rs.getObject(6) == null ? null : rs.getLong(6)),
                        memberId);
        Row r = row.orElseThrow(Gate::ended);
        if (!"ACTIVE".equals(r.status())) {
            throw new ApiError(401, "ACCOUNT_INACTIVE", "This account is not active");
        }
        if (!"ACTIVE".equals(r.pgStatus())) {
            throw new ApiError(403, "PG_SUSPENDED", "This PG is suspended on Nestly");
        }
        if (r.device() == null || r.device() != tokenDevice) {
            // The device this session was issued for has been replaced or reset.
            throw new ApiError(401, null, "Your session ended because the device was changed");
        }
        return new Ctx(memberId, r.pgId(), Role.valueOf(r.role()), r.name(), tokenDevice);
    }

    private static ApiError ended() {
        return new ApiError(401, null, "Session is no longer valid");
    }

    private static long parse(String s) {
        try {
            return Long.parseLong(s);
        } catch (NumberFormatException e) {
            throw ended();
        }
    }

    static long number(Object o) {
        if (o instanceof Number n) {
            return n.longValue();
        }
        if (o instanceof String s) {
            try {
                return Long.parseLong(s);
            } catch (NumberFormatException e) {
                return 0;
            }
        }
        return 0;
    }
}
