package dev.thiru.nestly.features;

import dev.thiru.nestly.TestApp;
import in.jolt.test.JoltTest;
import java.util.concurrent.ConcurrentHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;

/** Shared setup for the lane B integration tests: a fresh app per test and small JSON helpers. */
abstract class LaneBTest {
    protected TestApp t;
    private final Map<String, String> tokens = new ConcurrentHashMap<>();

    @BeforeEach
    void up() {
        t = TestApp.start();
    }

    @AfterEach
    void down() {
        t.close();
    }

    /** Access token for a demo member, logging in once per test. */
    protected String tok(String memberCode) {
        return tokens.computeIfAbsent(memberCode, t::login);
    }

    protected JoltTest.Result get(String who, String path) {
        return t.as(tok(who), t.http().get(path)).send();
    }

    protected JoltTest.Result post(String who, String path, Object body) {
        return t.as(tok(who), t.http().post(path).json(body)).send();
    }

    protected JoltTest.Result patch(String who, String path, Object body) {
        return t.as(tok(who), t.http().patch(path).json(body)).send();
    }

    protected JoltTest.Result delete(String who, String path) {
        return t.as(tok(who), t.http().delete(path)).send();
    }

    @SuppressWarnings("unchecked")
    protected static Map<String, Object> obj(JoltTest.Result r) {
        return r.json(Map.class);
    }

    @SuppressWarnings("unchecked")
    protected static List<Map<String, Object>> list(JoltTest.Result r) {
        return r.json(List.class);
    }

    @SuppressWarnings("unchecked")
    protected static Map<String, Object> map(Object o) {
        return (Map<String, Object>) o;
    }

    @SuppressWarnings("unchecked")
    protected static List<Map<String, Object>> maps(Object o) {
        return (List<Map<String, Object>>) o;
    }

    protected static long num(Object o) {
        return ((Number) o).longValue();
    }

    /** Member id of a demo member of the caller's own PG, via GET /api/members. */
    protected long memberId(String who, String memberCode) {
        return list(get(who, "/api/members").status(200)).stream()
                .filter(m -> memberCode.equals(m.get("memberCode")))
                .map(m -> num(m.get("id")))
                .findFirst()
                .orElseThrow(() -> new AssertionError("no member " + memberCode));
    }

    /** Asserts that a response is a problem with this status and code. */
    protected static JoltTest.Result problem(JoltTest.Result r, int status, String code) {
        r.status(status);
        if (code != null) {
            org.junit.jupiter.api.Assertions.assertEquals(code, r.jsonField("code"), r.text());
        }
        return r;
    }

    /** The field names of a 422's {@code errors} map. */
    protected static Map<String, Object> errors(JoltTest.Result r) {
        r.status(422);
        return map(obj(r).get("errors"));
    }
}
