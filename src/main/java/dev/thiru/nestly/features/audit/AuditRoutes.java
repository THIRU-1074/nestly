package dev.thiru.nestly.features.audit;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import in.jolt.Router;
import java.util.List;
import java.util.Map;

/** GET /api/manage/audit: the caller's PG audit trail, newest first (owner/manager). */
public final class AuditRoutes {
    static final int DEFAULT_LIMIT = 100;
    static final int MAX_LIMIT = 500;

    /** Mirrors AuditEntry in types.ts. */
    public record AuditEntry(long id, MemberPublic actor, String action, String detail, String createdAt) {}

    private final Deps deps;

    public AuditRoutes(Deps deps) {
        this.deps = deps;
    }

    public void register(Router r) {
        r.get("/manage/audit", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            int limit = limit(req.query("limit"));
            Map<Long, MemberPublic> members = deps.members().all(deps.db(), ctx.pgId());
            List<AuditEntry> out = deps.db().query(
                    "SELECT id, actor_id, action, detail, created_at FROM audit_log WHERE pg_id = ? ORDER BY id DESC LIMIT ?",
                    rs -> {
                        Object actor = rs.getObject(2);
                        return new AuditEntry(
                                rs.getLong(1), actor == null ? null : members.get(rs.getLong(2)), rs.getString(3),
                                rs.getString(4), rs.getString(5));
                    },
                    ctx.pgId(), limit);
            res.json(out);
        });
    }

    private static int limit(String v) {
        if (v == null || v.isBlank()) {
            return DEFAULT_LIMIT;
        }
        try {
            return (int) Math.max(1, Math.min(MAX_LIMIT, Long.parseLong(v.strip())));
        } catch (NumberFormatException e) {
            throw new ApiError(422, null, "Validation failed", Map.of("limit", "must be a number"));
        }
    }
}
