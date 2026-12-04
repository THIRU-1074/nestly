package dev.thiru.nestly.core;

import in.jolt.db.Sql;
import java.time.Clock;

/** Appends to audit_log. Call it inside the same transaction as the change it records. */
public final class Audit {
    private final Clock clock;

    public Audit(Clock clock) {
        this.clock = clock;
    }

    /**
     * @param pgId tenant, or 0 for platform-level actions
     * @param actorId member id, or 0 for the platform admin / system
     */
    public void log(Sql sql, long pgId, long actorId, String action, String detail) {
        sql.update(
                "INSERT INTO audit_log (pg_id, actor_id, action, detail, created_at) VALUES (?,?,?,?,?)",
                pgId == 0 ? null : pgId,
                actorId == 0 ? null : actorId,
                action,
                detail == null ? "" : detail,
                clock.instant().toString());
    }
}
