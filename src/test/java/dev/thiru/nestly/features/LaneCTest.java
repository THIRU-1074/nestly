package dev.thiru.nestly.features;

import in.jolt.test.JoltTest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Shared helpers for the lane C tests (utilities, bills/expenses, inventory, room tags). The clock
 * starts at Monday 2026-12-07 10:00 IST, so "last month" is 2026-11.
 *
 * <p>Demo facts used: SRV rooms A-101 (AC: SRV-0004, SRV-0005), A-102 (NON_AC: SRV-0006, -0007,
 * -0009), B-201 (AC: SRV-0008), B-202 (NON_AC, empty). SRV bills electricity METERED_PER_ROOM at Rs
 * 9 on AC rooms; 2026-11 readings A-101 4120-4204, B-201 3870-3931. GRN includes electricity and
 * charges internet FIXED_PER_RESIDENT Rs 300.
 */
abstract class LaneCTest extends LaneBTest {
    static final String OWNER = "SRV-0001";
    static final String MANAGER = "SRV-0002";
    static final String KITCHEN = "SRV-0003";
    static final String R1 = "SRV-0004";
    static final String R2 = "SRV-0005";
    static final String R3 = "SRV-0006";
    static final String R5 = "SRV-0008";
    static final String GRN_OWNER = "GRN-0001";
    static final String GRN_R1 = "GRN-0002";

    protected JoltTest.Result put(String who, String path, Object body) {
        return t.as(tok(who), t.http().put(path).json(body)).send();
    }

    /** Replaces the utility policy through PUT /api/pg/settings (the rest of the settings unchanged). */
    protected Map<String, Object> setUtilities(String who, Map<String, Object> utilities) {
        Map<String, Object> s = new HashMap<>(obj(get(who, "/api/pg/settings").status(200)));
        s.put("utilities", utilities);
        return obj(put(who, "/api/pg/settings", s).status(200));
    }

    protected static Map<String, Object> electricity(String mode, double rate, String appliesTo) {
        return Map.of("mode", mode, "ratePerUnit", rate, "appliesTo", appliesTo);
    }

    protected static Map<String, Object> internet(String mode, int perResident) {
        return Map.of("mode", mode, "monthlyPerResident", perResident);
    }

    /** {memberCode: amount} of rent dues of one kind and period, read straight from the DB. */
    protected Map<String, Integer> dues(String kind, String period) {
        Map<String, Integer> out = new HashMap<>();
        t.deps().db().query(
                        "SELECT m.member_code, d.amount FROM rent_dues d JOIN members m ON m.id = d.member_id"
                                + " WHERE d.kind = ? AND d.period = ?",
                        rs -> Map.entry(rs.getString(1), rs.getInt(2)), kind, period)
                .forEach(e -> out.put(e.getKey(), e.getValue()));
        return out;
    }

    protected long roomId(String who, String label) {
        return list(get(who, "/api/rooms").status(200)).stream()
                .filter(r -> label.equals(r.get("label")))
                .map(r -> num(r.get("id")))
                .findFirst().orElseThrow();
    }

    protected int audits(String action) {
        return t.deps().db().queryOne("SELECT COUNT(*) FROM audit_log WHERE action = ?", rs -> rs.getInt(1), action).orElseThrow();
    }

    protected static List<String> strings(Object o) {
        @SuppressWarnings("unchecked")
        List<String> l = (List<String>) o;
        return l;
    }
}
