package dev.thiru.nestly.features;

import dev.thiru.nestly.TestApp;
import in.jolt.test.JoltTest;
import java.util.Base64;
import java.util.List;
import java.util.Map;

/** Helpers shared by the lane A integration tests. */
final class LaneA {
    static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");

    private LaneA() {}

    static long memberId(TestApp t, String code) {
        return t.deps().db().queryOne("SELECT id FROM members WHERE member_code = ?", rs -> rs.getLong(1), code).orElseThrow();
    }

    static long pgId(TestApp t, String code) {
        return t.deps().db().queryOne("SELECT pg_id FROM members WHERE member_code = ?", rs -> rs.getLong(1), code).orElseThrow();
    }

    /** Inserts an encrypted proof/photo file owned by {@code code} (same as POST /api/files would). */
    static long file(TestApp t, String code) {
        Map<String, Object> f = t.sealFile(PNG, t.pgPublicKey(code), t.memberPublicKey(code));
        byte[] ct = (byte[]) f.get("ciphertext");
        return t.deps().db().insert(
                        "INSERT INTO files (pg_id, uploaded_by, content_type, size, data, created_at, envelope) VALUES (?,?,?,?,?,?,?)",
                        pgId(t, code), memberId(t, code), "application/vnd.nestly.sealed", ct.length, ct, t.deps().nowText(),
                        f.get("envelope"))
                .orElseThrow();
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> map(JoltTest.Result r) {
        return r.json(Map.class);
    }

    @SuppressWarnings("unchecked")
    static List<Map<String, Object>> list(JoltTest.Result r) {
        return r.json(List.class);
    }

    /** Navigates nested maps: get(m, "meals", "LUNCH", "status"). */
    @SuppressWarnings("unchecked")
    static Object get(Object root, String... path) {
        Object cur = root;
        for (String p : path) {
            cur = ((Map<String, Object>) cur).get(p);
        }
        return cur;
    }

    static long id(Map<String, Object> m) {
        return ((Number) m.get("id")).longValue();
    }

    static long num(Object o) {
        return ((Number) o).longValue();
    }
}
