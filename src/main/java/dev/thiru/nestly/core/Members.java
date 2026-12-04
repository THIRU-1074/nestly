package dev.thiru.nestly.core;

import in.jolt.db.Sql;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Tenant-scoped lookups of {@link MemberPublic}. Every method takes the caller's pgId, so a member
 * id from another PG simply is not found.
 */
public final class Members {

    /** Columns: id, member_code, display_name, role, room (current room label or NULL). */
    public static final String PUBLIC_SELECT =
            "SELECT m.id, m.member_code, m.display_name, m.role,"
                    + " (SELECT r.label FROM allotments a JOIN rooms r ON r.id = a.room_id"
                    + "  WHERE a.member_id = m.id AND a.to_date IS NULL) AS room"
                    + " FROM members m";

    public static MemberPublic map(ResultSet rs) throws SQLException {
        return new MemberPublic(
                rs.getLong("id"),
                rs.getString("member_code"),
                rs.getString("display_name"),
                rs.getString("role"),
                rs.getString("room"));
    }

    public Optional<MemberPublic> find(Sql sql, long pgId, long memberId) {
        return sql.queryOne(
                PUBLIC_SELECT + " WHERE m.pg_id = ? AND m.id = ?", Members::map, pgId, memberId);
    }

    /** Like {@link #find} but returns null for a 0/absent id (for nullable references). */
    public MemberPublic orNull(Sql sql, long pgId, Long memberId) {
        if (memberId == null || memberId <= 0) {
            return null;
        }
        return find(sql, pgId, memberId).orElse(null);
    }

    /** Every member of the PG (any status), keyed by id: one query for list endpoints. */
    public Map<Long, MemberPublic> all(Sql sql, long pgId) {
        List<MemberPublic> list = sql.query(PUBLIC_SELECT + " WHERE m.pg_id = ?", Members::map, pgId);
        Map<Long, MemberPublic> out = new HashMap<>();
        for (MemberPublic m : list) {
            out.put(m.id(), m);
        }
        return out;
    }

    /** Active members only, ordered by display name. */
    public List<MemberPublic> active(Sql sql, long pgId) {
        return sql.query(
                PUBLIC_SELECT
                        + " WHERE m.pg_id = ? AND m.status = 'ACTIVE' ORDER BY m.display_name COLLATE NOCASE",
                Members::map,
                pgId);
    }
}
