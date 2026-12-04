package dev.thiru.nestly.features.platform;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import dev.thiru.nestly.web.Role;
import in.jolt.Router;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.util.List;

/**
 * The SaaS operator's view: every PG, with no resident PII (only counts and the owner's name).
 */
public final class PlatformRoutes {

    /** Mirrors PgSummary in types.ts. */
    public record PgSummary(
            long id, String name, String code, String accent, String city, String status,
            String ownerName, int residents, String createdAt) {}

    public record StatusReq(String status) {}

    private static final String SELECT =
            "SELECT p.id, p.name, p.code, p.accent, p.city, p.status,"
                    + " COALESCE((SELECT full_name FROM members o WHERE o.pg_id = p.id AND o.role = 'PG_OWNER' ORDER BY o.id LIMIT 1), ''),"
                    + " (SELECT COUNT(*) FROM members r WHERE r.pg_id = p.id AND r.role = 'RESIDENT' AND r.status = 'ACTIVE'),"
                    + " p.created_at FROM pgs p";

    private final Deps deps;

    public PlatformRoutes(Deps deps) {
        this.deps = deps;
    }

    private static PgSummary map(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new PgSummary(
                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                rs.getString(6), rs.getString(7), rs.getInt(8), rs.getString(9));
    }

    public void register(Router r) {
        r.get("/platform/pgs", (req, res) -> {
            Ctx.of(req).require(Role.PLATFORM_ADMIN);
            List<PgSummary> all = deps.db().query(SELECT + " ORDER BY p.id DESC", PlatformRoutes::map);
            res.json(all);
        });
        r.patch("/platform/pgs/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.PLATFORM_ADMIN);
            long id = Http.id(req, "id");
            StatusReq in = Http.body(req, StatusReq.class);
            if (!"ACTIVE".equals(in.status()) && !"SUSPENDED".equals(in.status())) {
                throw new ApiError(422, null, "Validation failed", java.util.Map.of("status", "must be ACTIVE or SUSPENDED"));
            }
            PgSummary out = deps.db().inTransaction(TxMode.IMMEDIATE, (Sql sql) -> {
                if (sql.update("UPDATE pgs SET status = ? WHERE id = ?", in.status(), id) == 0) {
                    throw ApiError.notFound("PG");
                }
                deps.audit().log(sql, id, ctx.memberId(), "PG_" + in.status(), "by platform admin");
                return sql.queryOne(SELECT + " WHERE p.id = ?", PlatformRoutes::map, id).orElseThrow();
            });
            res.json(out);
        });
    }
}
