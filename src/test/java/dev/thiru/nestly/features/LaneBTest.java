package dev.thiru.nestly.features;

import dev.thiru.nestly.TestApp;
import dev.thiru.nestly.crypto.E2e;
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

    protected long dbMemberId(String memberCode) {
        return t.deps().db().queryOne("SELECT id FROM members WHERE member_code = ?", rs -> rs.getLong(1), memberCode).orElseThrow();
    }

    private Map<String, Object> channelOf(String who, long channelId) {
        return list(get(who, "/api/chat/channels").status(200)).stream()
                .filter(c -> num(c.get("id")) == channelId)
                .findFirst()
                .orElseThrow(() -> new AssertionError(who + " cannot see channel " + channelId));
    }

    private E2e.KeyWrap wrapOf(Object json) {
        return t.deps().fromJson(t.deps().toJson(json), E2e.KeyWrap.class);
    }

    /**
     * Sends a DM like the browser does: seals {@code text} under the newest channel key {@code who}
     * can open with their key (unlocked with {@code password}), creating a new generation for both
     * participants when they hold none.
     */
    protected JoltTest.Result sendDm(String who, String password, long channelId, String text) {
        Map<String, Object> ch = channelOf(who, channelId);
        Map<String, Object> keys = map(ch.get("keys"));
        List<Map<String, Object>> mine = maps(keys.get("mine"));
        byte[] key;
        int gen;
        if (mine.isEmpty()) {
            gen = (int) num(keys.get("latestGen")) + 1;
            key = E2e.random(32);
            String myPub = t.memberPublicKey(who);
            Map<String, Object> peer = map(keys.get("peerKey"));
            long peerId = num(map(ch.get("other")).get("id"));
            post(who, "/api/chat/channels/" + channelId + "/keys", Map.of("gen", gen, "wraps", List.of(
                    Map.of("memberId", dbMemberId(who), "memberKeyId", E2e.keyId(myPub), "wrap", E2e.wrap(key, myPub)),
                    Map.of("memberId", peerId, "memberKeyId", peer.get("keyId"),
                            "wrap", E2e.wrap(key, (String) peer.get("publicKey")))))).status(200);
        } else {
            Map<String, Object> last = mine.get(mine.size() - 1);
            gen = (int) num(last.get("gen"));
            key = E2e.unwrap(wrapOf(last.get("wrap")), t.unlock(who, password));
        }
        return post(who, "/api/chat/channels/" + channelId + "/messages",
                Map.of("body", t.deps().toJson(E2e.seal(key, E2e.utf8(text), gen))));
    }

    protected JoltTest.Result sendDm(String who, long channelId, String text) {
        return sendDm(who, "nestly-demo", channelId, text);
    }

    /** Decrypts a DM message as {@code who}'s browser would (null when no key of theirs opens it). */
    protected String readDm(String who, String password, long channelId, Map<String, Object> message) {
        E2e.Sealed s = t.deps().fromJson((String) message.get("body"), E2e.Sealed.class);
        for (Map<String, Object> w : maps(map(channelOf(who, channelId).get("keys")).get("mine"))) {
            if (num(w.get("gen")) == s.k()) {
                byte[] key = E2e.unwrap(wrapOf(w.get("wrap")), t.unlock(who, password));
                return new String(E2e.open(key, s), java.nio.charset.StandardCharsets.UTF_8);
            }
        }
        return null;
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
