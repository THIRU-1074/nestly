package dev.thiru.nestly.features;

import static dev.thiru.nestly.features.LaneA.get;
import static dev.thiru.nestly.features.LaneA.list;
import static dev.thiru.nestly.features.LaneA.map;
import static dev.thiru.nestly.features.LaneA.num;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.TestApp;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Tenant isolation, PII hiding and the per-role dashboard for lane A endpoints. */
class LaneASecurityTest {
    /** Demo phones are "+91 9840000xxx"; emails end in @example.com. */
    static final Pattern PII = Pattern.compile("9840\\d{6}|\\+91|@example\\.com|Aadhaar|XXXX-");

    TestApp t;

    @BeforeEach
    void up() {
        t = TestApp.start();
    }

    @AfterEach
    void down() {
        t.close();
    }

    private long srvId(String sql) {
        return t.deps().db().queryOne(sql + " AND pg_id = ? ORDER BY id LIMIT 1", rs -> rs.getLong(1), LaneA.pgId(t, "SRV-0001"))
                .orElseThrow();
    }

    @Test
    void otherPgIdsAre404() {
        String grnOwner = t.login("GRN-0001");
        String grnResident = t.login("GRN-0002");
        long complaint = srvId("SELECT id FROM complaints WHERE 1=1");
        long payment = srvId("SELECT id FROM rent_payments WHERE status = 'PENDING'");
        long due = srvId("SELECT id FROM rent_dues WHERE 1=1");
        long poll = srvId("SELECT id FROM polls WHERE 1=1");
        long leave = srvId("SELECT id FROM meal_leaves WHERE 1=1");
        long option = t.deps().db().queryOne("SELECT id FROM poll_options WHERE poll_id = ?", rs -> rs.getLong(1), poll).orElseThrow();

        t.as(grnOwner, t.http().get("/api/complaints/" + complaint)).expect(404);
        t.as(grnOwner, t.http().post("/api/complaints/" + complaint + "/status").json(Map.of("status", "CLOSED"))).expect(404);
        t.as(grnOwner, t.http().post("/api/complaints/" + complaint + "/comments").json(Map.of("body", "x"))).expect(404);
        t.as(grnOwner, t.http().post("/api/complaints/" + complaint + "/assign").json(Map.of("memberId", LaneA.memberId(t, "GRN-0001")))).expect(404);
        t.as(grnOwner, t.http().post("/api/manage/rent/payments/" + payment + "/approve")).expect(404);
        t.as(grnOwner, t.http().post("/api/manage/rent/payments/" + payment + "/reject").json(Map.of("reason", "x"))).expect(404);
        t.as(grnOwner, t.http().post("/api/menu/polls/" + poll + "/vote").json(Map.of("optionId", option))).expect(404);
        t.as(grnOwner, t.http().post("/api/manage/menu/polls/" + poll + "/close")).expect(404);
        t.as(grnOwner, t.http().post("/api/manage/rent/dues").json(Map.of("memberId", LaneA.memberId(t, "SRV-0004"),
                "period", "2026-12", "amount", 100, "note", "x"))).expect(404);
        t.as(grnResident, t.http().delete("/api/meals/me/leaves/" + leave)).expect(404);
        long grnFile = LaneA.file(t, "GRN-0002");
        t.as(grnResident, t.http().post("/api/rent/payments").json(Map.of("dueId", due, "amount", 100, "method", "UPI",
                "utr", "UTR777777", "paidOn", "2026-12-06", "proofFileId", grnFile))).expect(404);

        // A GRN complaint cannot be assigned to an SRV member either.
        long grnComplaint = LaneA.id(map(t.as(grnResident, t.http().post("/api/complaints").json(Map.of(
                "category", "WIFI", "title", "No signal", "priority", "LOW"))).expect(201)));
        t.as(grnOwner, t.http().post("/api/complaints/" + grnComplaint + "/assign")
                .json(Map.of("memberId", LaneA.memberId(t, "SRV-0002")))).expect(404);

        // Lists only ever show the caller's PG.
        List<Map<String, Object>> complaints = list(t.as(grnOwner, t.http().get("/api/complaints")).expect(200));
        assertEquals(1, complaints.size());
        assertTrue(list(t.as(grnOwner, t.http().get("/api/manage/rent/payments")).expect(200)).isEmpty());
        assertTrue(list(t.as(grnOwner, t.http().get("/api/manage/rent/dues")).expect(200)).isEmpty());
        assertTrue(list(t.as(grnOwner, t.http().get("/api/menu/polls")).expect(200)).isEmpty());
        assertTrue(list(t.as(grnOwner, t.http().get("/api/menu/feedback/summary")).expect(200)).isEmpty());
        Map<String, Object> hc = map(t.as(grnOwner, t.http().get("/api/meals/headcount")).expect(200));
        assertEquals(2L, num(get(hc, "meals", "DINNER", "total")));
        assertEquals(0L, num(map(t.as(grnOwner, t.http().get("/api/meals/stats")).expect(200)).get("platesSkipped")));
        String dash = t.as(grnOwner, t.http().get("/api/dashboard")).expect(200).text();
        assertFalse(dash.contains("SRV-"), dash);
        assertEquals(2L, num(map(t.as(grnOwner, t.http().post("/api/manage/rent/generate").json(Map.of("period", "2027-01"))).expect(200)).get("created")));
    }

    @Test
    void residentResponsesHaveNoPii() {
        String r1 = t.login("SRV-0004");
        String kitchen = t.login("SRV-0003");
        long complaint = t.deps().db().queryOne("SELECT id FROM complaints WHERE raised_by = ?", rs -> rs.getLong(1),
                LaneA.memberId(t, "SRV-0004")).orElseThrow();
        List<String> residentPaths = List.of(
                "/api/complaints", "/api/complaints/" + complaint, "/api/meals/me", "/api/meals/me/leaves", "/api/rent/me",
                "/api/menu", "/api/menu/polls", "/api/menu/feedback/me", "/api/dashboard");
        for (String path : residentPaths) {
            String body = t.as(r1, t.http().get(path)).expect(200).text();
            assertFalse(PII.matcher(body).find(), path + " leaked PII: " + body);
        }
        for (String path : List.of("/api/meals/headcount", "/api/meals/stats", "/api/menu/feedback/summary", "/api/dashboard")) {
            String body = t.as(kitchen, t.http().get(path)).expect(200).text();
            assertFalse(PII.matcher(body).find(), path + " leaked PII: " + body);
        }
        String r4 = t.login("SRV-0007");
        String leaves = t.as(r4, t.http().get("/api/meals/me/leaves")).expect(200).text();
        assertTrue(leaves.contains("family function"));
        assertFalse(PII.matcher(leaves).find());
    }

    @Test
    void dashboardIsComposedPerRole() {
        long srv = LaneA.pgId(t, "SRV-0001");
        long channel = t.deps().db().queryOne("SELECT id FROM chat_channels WHERE pg_id = ? AND kind = 'ANNOUNCEMENTS'",
                rs -> rs.getLong(1), srv).orElseThrow();
        for (String body : List.of("Water tank cleaning on Sunday", "Pest control on Wednesday", "Rent due by the 5th", "Diwali dinner!")) {
            t.deps().db().update("INSERT INTO chat_messages (pg_id, channel_id, author_id, body, created_at) VALUES (?,?,?,?,?)",
                    srv, channel, LaneA.memberId(t, "SRV-0001"), body, t.deps().nowText());
        }

        Map<String, Object> owner = map(t.as(t.login("SRV-0001"), t.http().get("/api/dashboard")).expect(200));
        assertEquals("PG_OWNER", owner.get("role"));
        assertEquals(10L, num(get(owner, "occupancy", "beds")));
        assertEquals(6L, num(get(owner, "occupancy", "occupied")));
        assertEquals(1L, num(owner.get("pendingPayments")));
        assertEquals(0L, num(owner.get("pendingDevices")));
        assertEquals(2L, num(owner.get("openComplaints")));
        assertEquals(6 * 8500L - 8500L, num(owner.get("outstandingRent")));
        assertEquals("2026-12-08", get(owner, "tomorrowHeadcount", "date"));
        assertEquals("2026-12-07", get(owner, "todayHeadcount", "date"));
        assertFalse(owner.containsKey("myOutstanding"));
        assertEquals(1L, num(owner.get("openPolls")));
        // DemoB seeds one tournament in REGISTRATION.
        assertEquals(1L, num(owner.get("upcomingTournaments")));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> ann = (List<Map<String, Object>>) owner.get("announcements");
        assertEquals(3, ann.size());
        assertEquals("Diwali dinner!", ann.get(0).get("body"));
        assertEquals("SRV-0001", get(ann.get(0), "author", "memberCode"));
        assertEquals(channel, num(ann.get(0).get("channelId")));

        Map<String, Object> kitchen = map(t.as(t.login("SRV-0003"), t.http().get("/api/dashboard")).expect(200));
        assertTrue(kitchen.containsKey("todayHeadcount"));
        assertFalse(kitchen.containsKey("occupancy"));
        assertFalse(kitchen.containsKey("myOutstanding"));

        Map<String, Object> resident = map(t.as(t.login("SRV-0005"), t.http().get("/api/dashboard")).expect(200));
        assertEquals("RESIDENT", resident.get("role"));
        assertEquals(8500L, num(resident.get("myOutstanding")));
        assertEquals(1L, num(resident.get("myOpenComplaints")));
        assertEquals("2026-12-07", get(resident, "myTodayMeals", "date"));
        assertEquals("IN", get(resident, "myTodayMeals", "meals", "LUNCH", "status")); // WFH: Monday lunch IN
        assertFalse(resident.containsKey("occupancy"));
        assertFalse(resident.containsKey("todayHeadcount"));
        assertEquals(3, ((List<?>) resident.get("announcements")).size());
    }
}
