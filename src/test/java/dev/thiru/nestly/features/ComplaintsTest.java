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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ComplaintsTest {
    TestApp t;

    @BeforeEach
    void up() {
        t = TestApp.start();
    }

    @AfterEach
    void down() {
        t.close();
    }

    private Map<String, Object> create(String tok) {
        return map(t.as(tok, t.http().post("/api/complaints").json(Map.of(
                "category", "PLUMBING", "title", "Shower is cold", "description", "No hot water since morning",
                "priority", "HIGH"))).expect(201));
    }

    private JoltTest.Result status(String tok, long id, String status) {
        Map<String, Object> body = new HashMap<>();
        body.put("status", status);
        return t.as(tok, t.http().post("/api/complaints/" + id + "/status").json(body)).send();
    }

    private static void assertInvalid(JoltTest.Result r) {
        assertEquals(409, r.status(), r.text());
        assertEquals("INVALID_STATE", r.jsonField("code"));
    }

    @Test
    void transitionsFollowTheRules() {
        String r1 = t.login("SRV-0004");
        String manager = t.login("SRV-0002");
        Map<String, Object> c = create(r1);
        long id = LaneA.id(c);
        assertEquals("OPEN", c.get("status"));
        assertEquals("SRV-0004", get(c, "raisedBy", "memberCode"));
        assertNull(c.get("assignee"));
        assertEquals(0L, num(c.get("commentCount")));

        assertInvalid(status(r1, id, "IN_PROGRESS")); // the raiser cannot start work
        assertInvalid(status(manager, id, "RESOLVED")); // OPEN -> RESOLVED skips a step

        Map<String, Object> d = map(status(manager, id, "IN_PROGRESS").status(200));
        assertEquals("IN_PROGRESS", d.get("status"));
        assertEquals(1L, num(d.get("commentCount")));
        assertEquals("IN_PROGRESS", get(((List<?>) d.get("comments")).get(0), "statusChange"));

        d = map(t.as(manager, t.http().post("/api/complaints/" + id + "/status")
                .json(Map.of("status", "RESOLVED", "note", "Geyser fixed"))).expect(200));
        assertEquals("RESOLVED", d.get("status"));
        assertTrue(d.get("resolvedAt") != null);
        assertEquals("Geyser fixed", get(((List<?>) d.get("comments")).get(1), "body"));

        // The raiser reopens within 3 days.
        d = map(status(r1, id, "OPEN").status(200));
        assertEquals("OPEN", d.get("status"));
        assertNull(d.get("resolvedAt"));

        status(manager, id, "IN_PROGRESS").status(200);
        status(manager, id, "RESOLVED").status(200);
        t.clock().advance(Duration.ofDays(3).plusHours(1));
        r1 = t.login("SRV-0004");
        manager = t.login("SRV-0002");
        assertInvalid(status(r1, id, "OPEN")); // too late to reopen
        d = map(status(r1, id, "CLOSED").status(200)); // confirm
        assertEquals("CLOSED", d.get("status"));
        assertInvalid(status(manager, id, "CLOSED"));
        assertInvalid(status(manager, id, "IN_PROGRESS"));
        assertEquals(6L, num(d.get("commentCount")));

        int audits = t.deps().db().queryOne("SELECT COUNT(*) FROM audit_log WHERE action = 'COMPLAINT_STATUS' AND detail LIKE ?",
                rs -> rs.getInt(1), "complaint " + id + ":%").orElseThrow();
        assertEquals(4, audits);
    }

    @Test
    void adminsCanCloseFromAnyState() {
        String r1 = t.login("SRV-0004");
        String owner = t.login("SRV-0001");
        long id = LaneA.id(create(r1));
        assertEquals("CLOSED", map(status(owner, id, "CLOSED").status(200)).get("status"));
        t.as(owner, t.http().post("/api/complaints/" + id + "/status").json(Map.of("status", "DONE"))).expect(422);
    }

    @Test
    void residentsSeeOnlyTheirOwn() {
        String r1 = t.login("SRV-0004");
        String r2 = t.login("SRV-0005");
        String manager = t.login("SRV-0002");
        long id = LaneA.id(create(r1));

        List<Map<String, Object>> mine = list(t.as(r2, t.http().get("/api/complaints")).expect(200));
        assertTrue(mine.stream().allMatch(c -> "SRV-0005".equals(get(c, "raisedBy", "memberCode"))), mine.toString());
        t.as(r2, t.http().get("/api/complaints/" + id)).expect(404);
        t.as(r2, t.http().post("/api/complaints/" + id + "/comments").json(Map.of("body", "me too"))).expect(404);
        assertInvalidOr404(status(r2, id, "CLOSED"));

        assertTrue(list(t.as(manager, t.http().get("/api/complaints")).expect(200)).size() >= 5);
        assertEquals(1, list(t.as(manager, t.http().get("/api/complaints?status=IN_PROGRESS&category=PLUMBING")).expect(200)).size());
        t.as(manager, t.http().get("/api/complaints?status=WHATEVER")).expect(422);

        Map<String, Object> comment = map(t.as(r1, t.http().post("/api/complaints/" + id + "/comments").json(Map.of("body", "Still cold"))).expect(200));
        assertEquals("SRV-0004", get(comment, "author", "memberCode"));
        assertNull(comment.get("statusChange"));
        t.as(manager, t.http().post("/api/complaints/" + id + "/comments").json(Map.of("body", "On it"))).expect(200);
        assertEquals(2L, num(map(t.as(r1, t.http().get("/api/complaints/" + id)).expect(200)).get("commentCount")));
    }

    private static void assertInvalidOr404(JoltTest.Result r) {
        assertEquals(404, r.status(), r.text());
    }

    @Test
    void assignOnlyToStaffAndPhotoMustBeOwned() {
        String r1 = t.login("SRV-0004");
        String manager = t.login("SRV-0002");
        long id = LaneA.id(create(r1));
        long kitchenId = LaneA.memberId(t, "SRV-0003");
        long managerId = LaneA.memberId(t, "SRV-0002");
        long ownerId = LaneA.memberId(t, "SRV-0001");

        Map<String, Object> c = map(t.as(manager, t.http().post("/api/complaints/" + id + "/assign").json(Map.of("memberId", managerId))).expect(200));
        assertEquals("SRV-0002", get(c, "assignee", "memberCode"));
        c = map(t.as(manager, t.http().post("/api/complaints/" + id + "/assign").json(Map.of("memberId", ownerId))).expect(200));
        assertEquals("SRV-0001", get(c, "assignee", "memberCode"));
        // Kitchen staff and residents are not assignees.
        assertTrue(LaneA.map(t.as(manager, t.http().post("/api/complaints/" + id + "/assign")
                .json(Map.of("memberId", kitchenId))).expect(422)).toString().contains("memberId"));
        t.as(manager, t.http().post("/api/complaints/" + id + "/assign")
                .json(Map.of("memberId", LaneA.memberId(t, "SRV-0005")))).expect(422);
        t.as(r1, t.http().post("/api/complaints/" + id + "/assign").json(Map.of("memberId", managerId))).expect(403);

        // Kitchen staff cannot see a resident's complaint.
        String kitchen = t.login("SRV-0003");
        t.as(kitchen, t.http().get("/api/complaints/" + id)).expect(404);
        assertTrue(LaneA.list(t.as(kitchen, t.http().get("/api/complaints")).expect(200)).isEmpty());
        t.as(kitchen, t.http().post("/api/complaints/" + id + "/comments").json(Map.of("body", "hi"))).expect(404);

        long othersFile = LaneA.file(t, "SRV-0005");
        t.as(r1, t.http().post("/api/complaints").json(Map.of("category", "OTHER", "title", "x", "priority", "LOW",
                "photoFileId", othersFile))).expect(422);
        long myFile = LaneA.file(t, "SRV-0004");
        Map<String, Object> withPhoto = map(t.as(r1, t.http().post("/api/complaints").json(Map.of("category", "OTHER", "title", "Broken chair",
                "priority", "LOW", "photoFileId", myFile))).expect(201));
        assertEquals(myFile, num(withPhoto.get("photoFileId")));
        t.as(r1, t.http().post("/api/complaints").json(Map.of("category", "ALIENS", "title", "x", "priority", "LOW"))).expect(422);
    }
}
