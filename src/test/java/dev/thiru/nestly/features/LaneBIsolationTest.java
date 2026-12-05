package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.TestApp;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Tenant isolation, PII hiding and the audit log across the lane B endpoints. */
class LaneBIsolationTest extends LaneBTest {
    static final String SRV_MANAGER = "SRV-0002";
    static final String SRV_RESIDENT = "SRV-0004";
    static final String GRN_OWNER = "GRN-0001";
    static final String GRN_RESIDENT = "GRN-0002";

    @Test
    void otherPgIdsAre404() {
        long desk = num(list(get(SRV_MANAGER, "/api/hubs/workspace/resources").status(200)).get(0).get("id"));
        long booking = num(list(get(SRV_RESIDENT, "/api/hubs/workspace/bookings").status(200)).get(0).get("id"));
        Map<String, Object> carrom = list(get(SRV_RESIDENT, "/api/tournaments").status(200)).stream()
                .filter(x -> "COMPLETED".equals(x.get("status"))).findFirst().orElseThrow();
        Map<String, Object> fifa = list(get(SRV_RESIDENT, "/api/tournaments").status(200)).stream()
                .filter(x -> "REGISTRATION".equals(x.get("status"))).findFirst().orElseThrow();
        long carromId = num(carrom.get("id"));
        long fifaId = num(fifa.get("id"));
        Map<String, Object> match = maps(obj(get(SRV_RESIDENT, "/api/tournaments/" + carromId).status(200)).get("matches")).get(0);
        List<Map<String, Object>> srvChannels = list(get(SRV_RESIDENT, "/api/chat/channels").status(200));
        long srvMember = memberId(SRV_RESIDENT, "SRV-0005");

        for (String grn : List.of(GRN_OWNER, GRN_RESIDENT)) {
            patch(grn, "/api/manage/hubs/workspace/resources/" + desk, Map.of("active", false))
                    .status(GRN_OWNER.equals(grn) ? 404 : 403);
            problem(post(grn, "/api/hubs/workspace/bookings",
                    Map.of("resourceId", desk, "date", t.deps().today().plusDays(1).toString(), "start", "10:00", "end", "11:00")),
                    404, "NOT_FOUND");
            problem(delete(grn, "/api/hubs/workspace/bookings/" + booking), 404, "NOT_FOUND");

            problem(get(grn, "/api/tournaments/" + carromId), 404, "NOT_FOUND");
            problem(post(grn, "/api/tournaments/" + fifaId + "/register", Map.of()), 404, "NOT_FOUND");
            problem(delete(grn, "/api/tournaments/" + fifaId + "/register"), 404, "NOT_FOUND");
            problem(post(grn, "/api/tournaments/" + fifaId + "/start", Map.of()), 404, "NOT_FOUND");
            problem(post(grn, "/api/tournaments/" + fifaId + "/cancel", Map.of()), 404, "NOT_FOUND");
            problem(post(grn, "/api/tournaments/" + carromId + "/matches/" + num(match.get("id")) + "/result",
                    Map.of("winnerId", 1, "score", "")), 404, "NOT_FOUND");

            for (Map<String, Object> c : srvChannels) {
                long id = num(c.get("id"));
                problem(get(grn, "/api/chat/channels/" + id + "/messages"), 404, "NOT_FOUND");
                problem(post(grn, "/api/chat/channels/" + id + "/messages", Map.of("body", "hi")), 404, "NOT_FOUND");
                problem(post(grn, "/api/chat/channels/" + id + "/read", Map.of()), 404, "NOT_FOUND");
            }
            problem(post(grn, "/api/chat/dm", Map.of("memberId", srvMember)), 404, "NOT_FOUND");
        }

        // GRN sees only its own data.
        assertTrue(list(get(GRN_OWNER, "/api/tournaments").status(200)).isEmpty());
        assertTrue(list(get(GRN_OWNER, "/api/tournaments/leaderboard").status(200)).isEmpty());
        assertTrue(list(get(GRN_RESIDENT, "/api/hubs/workspace/bookings").status(200)).isEmpty());
        List<Map<String, Object>> grnChannels = list(get(GRN_RESIDENT, "/api/chat/channels").status(200));
        assertEquals(2, grnChannels.size());
        for (Map<String, Object> c : grnChannels) {
            assertTrue(c.get("lastMessage") == null, "GRN channels are empty");
            assertFalse(srvChannels.stream().anyMatch(s -> num(s.get("id")) == num(c.get("id"))));
        }
        String grnAudit = get(GRN_OWNER, "/api/manage/audit").status(200).text();
        assertFalse(grnAudit.contains("SRV-"), grnAudit);
        String grnRes = get(GRN_OWNER, "/api/hubs/workspace/resources").status(200).text();
        assertFalse(grnRes.contains("\"id\":" + desk + ","), grnRes);
    }

    @Test
    void noPiiInLaneBResponses() {
        // Generate some audit entries with actors first.
        long tid = num(obj(post(SRV_RESIDENT, "/api/tournaments", Map.of(
                        "name", "PII check", "game", "Chess", "description", "", "maxPlayers", 4,
                        "registrationClosesAt", t.deps().now().plusSeconds(3600).toString(),
                        "startsAt", t.deps().now().plusSeconds(7200).toString())).status(201)).get("id"));
        List<String> bodies = new ArrayList<>();
        for (String who : List.of(SRV_RESIDENT, SRV_MANAGER)) {
            for (String hub : List.of("workspace", "play")) {
                bodies.add(get(who, "/api/hubs/" + hub + "/resources").status(200).text());
                bodies.add(get(who, "/api/hubs/" + hub + "/bookings").status(200).text());
                bodies.add(get(who, "/api/hubs/" + hub + "/bookings?date=" + t.deps().today().plusDays(1)).status(200).text());
            }
            bodies.add(get(who, "/api/tournaments").status(200).text());
            bodies.add(get(who, "/api/tournaments/leaderboard").status(200).text());
            for (Map<String, Object> x : list(get(who, "/api/tournaments").status(200))) {
                bodies.add(get(who, "/api/tournaments/" + num(x.get("id"))).status(200).text());
            }
            bodies.add(post(who, "/api/tournaments/" + tid + "/register", Map.of()).status(200).text());
            for (Map<String, Object> c : list(get(who, "/api/chat/channels").status(200))) {
                bodies.add(get(who, "/api/chat/channels/" + num(c.get("id")) + "/messages").status(200).text());
            }
            bodies.add(get(who, "/api/chat/channels").status(200).text());
        }
        bodies.add(post(SRV_RESIDENT, "/api/chat/dm", Map.of("memberId", memberId(SRV_RESIDENT, "SRV-0007"))).status(200).text());
        bodies.add(get(SRV_MANAGER, "/api/manage/audit?limit=500").status(200).text());
        for (String raw : bodies) {
            // DM bodies and key wraps are base64 ciphertext, which may contain "+91" by chance.
            String body = TestApp.withoutCiphertext(raw);
            assertFalse(body.contains("9840"), body);
            assertFalse(body.contains("+91"), body);
            assertFalse(body.contains("@example.com"), body);
            assertFalse(body.contains("Aadhaar"), body);
            assertFalse(body.contains("fullName"), body);
        }
    }

    @Test
    void auditIsAdminOnlyNewestFirstAndCapped() {
        problem(get(SRV_RESIDENT, "/api/manage/audit"), 403, "FORBIDDEN");
        post(SRV_MANAGER, "/api/manage/hubs/play/resources", Map.of("name", "Foosball", "capacity", 4)).status(201);
        post(SRV_MANAGER, "/api/manage/hubs/play/resources", Map.of("name", "Darts", "capacity", 2)).status(201);
        List<Map<String, Object>> all = list(get(SRV_MANAGER, "/api/manage/audit").status(200));
        assertTrue(all.size() >= 2);
        assertEquals("HUB_RESOURCE_CREATED", all.get(0).get("action"));
        assertTrue(String.valueOf(all.get(0).get("detail")).contains("Darts"));
        assertEquals(SRV_MANAGER, map(all.get(0).get("actor")).get("memberCode"));
        for (int i = 1; i < all.size(); i++) {
            assertTrue(num(all.get(i - 1).get("id")) > num(all.get(i).get("id")), "newest first");
        }
        assertEquals(1, list(get(SRV_MANAGER, "/api/manage/audit?limit=1").status(200)).size());
        get(SRV_MANAGER, "/api/manage/audit?limit=lots").status(422);
        get("SRV-0001", "/api/manage/audit?limit=100000").status(200);
    }
}
