package dev.thiru.nestly.features;

import static dev.thiru.nestly.features.LaneA.get;
import static dev.thiru.nestly.features.LaneA.list;
import static dev.thiru.nestly.features.LaneA.map;
import static dev.thiru.nestly.features.LaneA.num;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.TestApp;
import in.jolt.test.JoltTest;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Weekly menu, polls and feedback. Harness "now" is Monday 2026-12-07 10:00 IST (04:30Z). */
class MenuTest {
    TestApp t;

    @BeforeEach
    void up() {
        t = TestApp.start();
    }

    @AfterEach
    void down() {
        t.close();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> option(Map<String, Object> poll, int i) {
        return ((List<Map<String, Object>>) poll.get("options")).get(i);
    }

    private Map<String, Object> createPoll(String tok, String closesAt) {
        return map(t.as(tok, t.http().post("/api/manage/menu/polls").json(Map.of(
                "question", "Friday dinner?", "options", List.of("Parotta", "Noodles"), "closesAt", closesAt))).expect(201));
    }

    private JoltTest.Result vote(String tok, long pollId, long optionId) {
        return t.as(tok, t.http().post("/api/menu/polls/" + pollId + "/vote").json(Map.of("optionId", optionId))).send();
    }

    @Test
    void voteAndChangeVote() {
        String kitchen = t.login("SRV-0003");
        String r1 = t.login("SRV-0004");
        String r2 = t.login("SRV-0005");
        Map<String, Object> poll = createPoll(kitchen, "2026-12-10T12:00:00Z");
        long id = LaneA.id(poll);
        assertEquals("OPEN", poll.get("status"));
        assertEquals("SRV-0003", get(poll, "createdBy", "memberCode"));
        assertNull(poll.get("myVote"));
        long a = LaneA.id(option(poll, 0));
        long b = LaneA.id(option(poll, 1));

        Map<String, Object> v = map(vote(r1, id, a).status(200));
        assertEquals(a, num(v.get("myVote")));
        assertEquals(1L, num(v.get("totalVotes")));

        v = map(vote(r1, id, b).status(200)); // change of vote
        assertEquals(b, num(v.get("myVote")));
        assertEquals(1L, num(v.get("totalVotes")));
        assertEquals(0L, num(option(v, 0).get("votes")));
        assertEquals(1L, num(option(v, 1).get("votes")));

        v = map(vote(r2, id, a).status(200));
        assertEquals(2L, num(v.get("totalVotes")));
        assertEquals(a, num(v.get("myVote")));

        // An option of another poll (the demo poll) is not valid here.
        List<Map<String, Object>> polls = list(t.as(r1, t.http().get("/api/menu/polls")).expect(200));
        Map<String, Object> demo = polls.stream().filter(p -> LaneA.id(p) != id).findFirst().orElseThrow();
        assertEquals(422, vote(r1, id, LaneA.id(option(demo, 0))).status());
        assertEquals(LaneA.id(option(demo, 0)), num(demo.get("myVote"))); // demo: r1 voted biryani
        assertEquals(4L, num(demo.get("totalVotes")));

        Map<String, Object> closed = map(t.as(kitchen, t.http().post("/api/manage/menu/polls/" + id + "/close")).expect(200));
        assertEquals("CLOSED", closed.get("status"));
        JoltTest.Result late = vote(r1, id, a);
        assertEquals(409, late.status());
        assertEquals("POLL_CLOSED", late.jsonField("code"));

        // Open polls come first.
        polls = list(t.as(r1, t.http().get("/api/menu/polls")).expect(200));
        assertEquals("OPEN", polls.get(0).get("status"));
        assertEquals("CLOSED", polls.get(polls.size() - 1).get("status"));
    }

    @Test
    void pollExpiresAndCreationIsValidated() {
        String kitchen = t.login("SRV-0003");
        String r1 = t.login("SRV-0004");
        Map<String, Object> poll = createPoll(kitchen, "2026-12-07T05:30:00Z"); // closes in one hour
        long id = LaneA.id(poll);
        long opt = LaneA.id(option(poll, 0));
        assertEquals(200, vote(r1, id, opt).status());
        t.clock().advance(Duration.ofHours(2));
        r1 = t.login("SRV-0004");
        JoltTest.Result r = vote(r1, id, opt);
        assertEquals(409, r.status());
        assertEquals("POLL_CLOSED", r.jsonField("code"));

        kitchen = t.login("SRV-0003");
        t.as(kitchen, t.http().post("/api/manage/menu/polls").json(Map.of("question", "Q", "options", List.of("one"),
                "closesAt", "2026-12-20T00:00:00Z"))).expect(422);
        t.as(kitchen, t.http().post("/api/manage/menu/polls").json(Map.of("question", "Q", "options", List.of("a", "b"),
                "closesAt", "2026-12-01T00:00:00Z"))).expect(422);
        t.as(r1, t.http().post("/api/manage/menu/polls").json(Map.of("question", "Q", "options", List.of("a", "b"),
                "closesAt", "2026-12-20T00:00:00Z"))).expect(403);
    }

    @Test
    void weeklyMenuFallsBackToDefault() {
        String r1 = t.login("SRV-0004");
        String kitchen = t.login("SRV-0003");
        Map<String, Object> week = map(t.as(r1, t.http().get("/api/menu")).expect(200));
        assertEquals("2026-12-07", week.get("weekStart"));
        assertEquals(21, ((List<?>) week.get("items")).size());
        t.as(r1, t.http().get("/api/menu?weekStart=2026-12-08")).expect(422);
        t.as(r1, t.http().put("/api/manage/menu").json(Map.of("weekStart", "2026-12-07", "items", List.of()))).expect(403);

        t.as(kitchen, t.http().put("/api/manage/menu").json(Map.of("weekStart", "2026-12-07",
                "items", List.of(Map.of("day", "MON", "meal", "LUNCH", "dishes", "Special thali"))))).expect(200);
        String thisWeek = t.as(r1, t.http().get("/api/menu?weekStart=2026-12-07")).expect(200).text();
        assertTrue(thisWeek.contains("Special thali"));
        assertTrue(thisWeek.contains("Chapati, kurma")); // MON dinner from the default template
        assertTrue(!t.as(r1, t.http().get("/api/menu?weekStart=2026-12-14")).expect(200).text().contains("Special thali"));
    }

    @Test
    void feedbackUpsertAndSummary() {
        String r1 = t.login("SRV-0004");
        String kitchen = t.login("SRV-0003");
        t.as(kitchen, t.http().put("/api/manage/menu").json(Map.of("weekStart", "2026-12-07",
                "items", List.of(Map.of("day", "MON", "meal", "BREAKFAST", "dishes", "Mini idli"))))).expect(200);

        Map<String, Object> f1 = map(t.as(r1, t.http().post("/api/menu/feedback")
                .json(Map.of("date", "2026-12-07", "meal", "BREAKFAST", "rating", 4, "comment", "Soft idlis"))).expect(200));
        Map<String, Object> f2 = map(t.as(r1, t.http().post("/api/menu/feedback")
                .json(Map.of("date", "2026-12-07", "meal", "BREAKFAST", "rating", 2, "comment", "Cold today"))).expect(200));
        assertEquals(LaneA.id(f1), LaneA.id(f2));
        assertEquals(2L, num(f2.get("rating")));
        assertEquals("SRV-0004", get(f2, "by", "memberCode"));

        t.as(r1, t.http().post("/api/menu/feedback").json(Map.of("date", "2026-12-08", "meal", "LUNCH", "rating", 4))).expect(422);
        t.as(r1, t.http().post("/api/menu/feedback").json(Map.of("date", "2026-11-20", "meal", "LUNCH", "rating", 4))).expect(422);
        t.as(r1, t.http().post("/api/menu/feedback").json(Map.of("date", "2026-12-07", "meal", "LUNCH", "rating", 6))).expect(422);
        t.as(r1, t.http().post("/api/menu/feedback").json(Map.of("date", "2026-12-07", "meal", "LUNCH", "rating", 3,
                "comment", "x".repeat(501)))).expect(422);

        List<Map<String, Object>> mine = list(t.as(r1, t.http().get("/api/menu/feedback/me")).expect(200));
        assertEquals(3, mine.size()); // two demo rows from yesterday + today's breakfast
        assertEquals("2026-12-07", mine.get(0).get("date"));
        t.as(r1, t.http().get("/api/menu/feedback/summary")).expect(403);

        List<Map<String, Object>> summary = list(t.as(kitchen, t.http().get("/api/menu/feedback/summary")).expect(200));
        Map<String, Object> today = summary.get(0);
        assertEquals("2026-12-07", today.get("date"));
        assertEquals("BREAKFAST", today.get("meal"));
        assertEquals("Mini idli", today.get("dishes"));
        assertEquals(1L, num(today.get("count")));
        assertEquals(2.0, ((Number) today.get("avg")).doubleValue());
        Map<String, Object> lunch = summary.stream()
                .filter(s -> "2026-12-06".equals(s.get("date")) && "LUNCH".equals(s.get("meal"))).findFirst().orElseThrow();
        assertEquals(3L, num(lunch.get("count")));
        assertEquals(3.0, ((Number) lunch.get("avg")).doubleValue());
        assertEquals(2, ((List<?>) lunch.get("comments")).size());
        assertEquals("Chicken / paneer biryani", lunch.get("dishes")); // Sunday lunch, default menu
    }
}
