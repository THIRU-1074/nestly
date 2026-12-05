package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.features.tournaments.Tournaments;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

/** Tournament registration, single-elimination brackets and the leaderboard. */
class TournamentsTest extends LaneBTest {
    static final String MANAGER = "SRV-0002";
    static final String[] RESIDENTS = {"SRV-0004", "SRV-0005", "SRV-0006", "SRV-0007", "SRV-0008", "SRV-0009"};

    private Map<String, Object> createReq(int maxPlayers, Duration closesIn, Duration startsIn) {
        Instant now = t.deps().now();
        Map<String, Object> m = new HashMap<>();
        m.put("name", "Test Cup");
        m.put("game", "Carrom");
        m.put("description", "");
        m.put("maxPlayers", maxPlayers);
        m.put("registrationClosesAt", now.plus(closesIn).toString());
        m.put("startsAt", now.plus(startsIn).toString());
        return m;
    }

    private long create(String who, int maxPlayers) {
        Map<String, Object> out = obj(post(who, "/api/tournaments", createReq(maxPlayers, Duration.ofHours(1), Duration.ofHours(2)))
                .status(201));
        assertEquals("REGISTRATION", out.get("status"));
        assertEquals(who, map(out.get("createdBy")).get("memberCode"));
        return num(out.get("id"));
    }

    private static List<Map<String, Object>> round(Map<String, Object> detail, int round) {
        return maps(detail.get("matches")).stream().filter(m -> num(m.get("round")) == round).collect(Collectors.toList());
    }

    private static Long id(Object member) {
        return member == null ? null : num(map(member).get("id"));
    }

    private Map<String, Object> result(String who, long tournament, Map<String, Object> match, Long winner) {
        return obj(post(who, "/api/tournaments/" + tournament + "/matches/" + num(match.get("id")) + "/result",
                Map.of("winnerId", winner, "score", "2-1")).status(200));
    }

    @Test
    void bracketForFivePlayers() {
        String organiser = RESIDENTS[0];
        long tid = create(organiser, 8);
        for (int i = 0; i < 5; i++) {
            Map<String, Object> reg = obj(post(RESIDENTS[i], "/api/tournaments/" + tid + "/register", Map.of()).status(200));
            assertEquals(true, reg.get("registered"));
        }
        problem(post(RESIDENTS[5], "/api/tournaments/" + tid + "/start", Map.of()), 403, "FORBIDDEN");

        Map<String, Object> d = obj(post(organiser, "/api/tournaments/" + tid + "/start", Map.of()).status(200));
        assertEquals("IN_PROGRESS", d.get("status"));
        assertEquals(3L, num(d.get("rounds")));
        assertEquals(7, maps(d.get("matches")).size(), "4 + 2 + 1 matches for a bracket of 8");

        List<Map<String, Object>> r1 = round(d, 1);
        assertEquals(4, r1.size());
        List<Map<String, Object>> byes = r1.stream().filter(m -> m.get("p2") == null).toList();
        assertEquals(3, byes.size());
        Set<Long> seen = new HashSet<>();
        for (Map<String, Object> m : r1) {
            assertNotNull(m.get("p1"));
            seen.add(id(m.get("p1")));
            if (m.get("p2") != null) {
                seen.add(id(m.get("p2")));
            }
        }
        assertEquals(5, seen.size(), "every player is seeded exactly once");
        for (Map<String, Object> bye : byes) {
            assertEquals(id(bye.get("p1")), id(bye.get("winner")), "a bye auto-advances");
        }
        // Bye winners already sit in round 2 at slot/2 (p1 for even slots, p2 for odd).
        List<Map<String, Object>> r2 = round(d, 2);
        for (Map<String, Object> bye : byes) {
            int slot = (int) num(bye.get("slot"));
            Map<String, Object> next = r2.get(slot / 2);
            assertEquals(id(bye.get("p1")), id(next.get(slot % 2 == 0 ? "p1" : "p2")));
        }
        Map<String, Object> real = r1.stream().filter(m -> m.get("p2") != null).findFirst().orElseThrow();
        int realSlot = (int) num(real.get("slot"));
        String side = realSlot % 2 == 0 ? "p1" : "p2";

        // A match without both players, or a winner who did not play, is rejected.
        Map<String, Object> theFinal = round(d, 3).get(0);
        problem(post(organiser, "/api/tournaments/" + tid + "/matches/" + num(theFinal.get("id")) + "/result",
                Map.of("winnerId", id(real.get("p1")), "score", "")), 409, "INVALID_STATE");
        assertTrue(errors(post(organiser, "/api/tournaments/" + tid + "/matches/" + num(real.get("id")) + "/result",
                Map.of("winnerId", id(byes.get(0).get("p1")), "score", ""))).containsKey("winnerId"));

        // Result propagates; a correction replaces the advanced player while round 2 is undecided.
        d = result(organiser, tid, real, id(real.get("p1")));
        assertEquals(id(real.get("p1")), id(round(d, 2).get(realSlot / 2).get(side)));
        d = result(MANAGER, tid, real, id(real.get("p2")));
        assertEquals(id(real.get("p2")), id(round(d, 2).get(realSlot / 2).get(side)), "admins may correct too");

        for (Map<String, Object> m : round(d, 2)) {
            assertNotNull(m.get("p1"));
            assertNotNull(m.get("p2"));
            d = result(organiser, tid, m, id(m.get("p1")));
        }
        // Round 2 decided: the round 1 result can no longer change.
        problem(post(organiser, "/api/tournaments/" + tid + "/matches/" + num(real.get("id")) + "/result",
                Map.of("winnerId", id(real.get("p1")), "score", "")), 409, "INVALID_STATE");

        theFinal = round(d, 3).get(0);
        assertEquals(id(round(d, 2).get(0).get("winner")), id(theFinal.get("p1")));
        assertEquals(id(round(d, 2).get(1).get("winner")), id(theFinal.get("p2")));
        assertEquals("IN_PROGRESS", d.get("status"));
        assertNull(d.get("winner"));
        d = result(organiser, tid, theFinal, id(theFinal.get("p2")));
        assertEquals("COMPLETED", d.get("status"));
        long champion = id(theFinal.get("p2"));
        assertEquals(champion, id(d.get("winner")));

        // Leaderboard: the demo carrom final (6 players, 5 real matches) plus these 4 real matches.
        List<Map<String, Object>> board = list(get(RESIDENTS[5], "/api/tournaments/leaderboard").status(200));
        assertEquals(2, board.stream().mapToLong(r -> num(r.get("titles"))).sum());
        assertEquals(9, board.stream().mapToLong(r -> num(r.get("matchWins"))).sum(), "byes do not count");
        Map<String, Object> champRow = board.stream().filter(r -> id(r.get("member")) == champion).findFirst().orElseThrow();
        assertTrue(num(champRow.get("titles")) >= 1);
        for (int i = 1; i < board.size(); i++) {
            Map<String, Object> a = board.get(i - 1);
            Map<String, Object> b = board.get(i);
            assertTrue(num(a.get("titles")) > num(b.get("titles"))
                    || (num(a.get("titles")) == num(b.get("titles")) && num(a.get("matchWins")) >= num(b.get("matchWins"))));
        }
        assertTrue(get(MANAGER, "/api/manage/audit").status(200).text().contains("TOURNAMENT_COMPLETED"));
    }

    @Test
    void registrationRules() {
        long tid = create(RESIDENTS[0], 2);
        String reg = "/api/tournaments/" + tid + "/register";
        post(RESIDENTS[0], reg, Map.of()).status(200);
        post(RESIDENTS[0], reg, Map.of()).status(200); // idempotent
        post(RESIDENTS[1], reg, Map.of()).status(200);
        problem(post(RESIDENTS[2], reg, Map.of()), 409, "CONFLICT"); // full

        Map<String, Object> out = obj(delete(RESIDENTS[1], reg).status(200));
        assertEquals(false, out.get("registered"));
        assertEquals(1, maps(out.get("participants")).size());
        post(RESIDENTS[2], reg, Map.of()).status(200);

        // After registrationClosesAt nobody can join.
        delete(RESIDENTS[2], reg).status(200);
        t.clock().advance(Duration.ofMinutes(61));
        problem(post(RESIDENTS[2], reg, Map.of()), 409, "INVALID_STATE");
        t.clock().advance(Duration.ofMinutes(-61));

        // Starting needs 2 players.
        problem(post(RESIDENTS[0], "/api/tournaments/" + tid + "/start", Map.of()), 409, "INVALID_STATE");
        post(RESIDENTS[2], reg, Map.of()).status(200);
        post(RESIDENTS[0], "/api/tournaments/" + tid + "/start", Map.of()).status(200);
        problem(post(RESIDENTS[0], "/api/tournaments/" + tid + "/start", Map.of()), 409, "INVALID_STATE");
        problem(delete(RESIDENTS[2], reg), 409, "INVALID_STATE");
        problem(post(RESIDENTS[3], reg, Map.of()), 409, "INVALID_STATE");

        // Cancel: organiser or admin only, once.
        problem(post(RESIDENTS[3], "/api/tournaments/" + tid + "/cancel", Map.of()), 403, "FORBIDDEN");
        Map<String, Object> cancelled = obj(post(MANAGER, "/api/tournaments/" + tid + "/cancel", Map.of()).status(200));
        assertEquals("CANCELLED", cancelled.get("status"));
        problem(post(RESIDENTS[0], "/api/tournaments/" + tid + "/cancel", Map.of()), 409, "INVALID_STATE");
    }

    @Test
    void createValidation() {
        String path = "/api/tournaments";
        String who = RESIDENTS[1];
        assertTrue(errors(post(who, path, createReq(1, Duration.ofHours(1), Duration.ofHours(2)))).containsKey("maxPlayers"));
        assertTrue(errors(post(who, path, createReq(65, Duration.ofHours(1), Duration.ofHours(2)))).containsKey("maxPlayers"));
        assertTrue(errors(post(who, path, createReq(8, Duration.ofHours(3), Duration.ofHours(2))))
                .containsKey("registrationClosesAt"));
        assertTrue(errors(post(who, path, createReq(8, Duration.ofHours(-1), Duration.ofHours(2))))
                .containsKey("registrationClosesAt"));
        assertTrue(errors(post(who, path, createReq(8, Duration.ofHours(-3), Duration.ofHours(-2)))).containsKey("startsAt"));
        Map<String, Object> bad = createReq(8, Duration.ofHours(1), Duration.ofHours(2));
        bad.put("startsAt", "next friday");
        assertTrue(errors(post(who, path, bad)).containsKey("startsAt"));
        // Closing exactly at the start is allowed; kitchen staff count as members too.
        post("SRV-0003", path, createReq(2, Duration.ofHours(2), Duration.ofHours(2))).status(201);
    }

    @Test
    void listAndDetailShowDemoData() {
        List<Map<String, Object>> all = list(get(RESIDENTS[0], "/api/tournaments").status(200));
        Map<String, Object> fifa = all.stream().filter(x -> "Weekend FIFA Cup".equals(x.get("name"))).findFirst().orElseThrow();
        assertEquals("REGISTRATION", fifa.get("status"));
        assertEquals(3, maps(fifa.get("participants")).size());
        assertEquals(true, fifa.get("registered"), "Arjun is registered in the demo");
        Map<String, Object> carrom = all.stream().filter(x -> "Carrom".equals(x.get("game"))).findFirst().orElseThrow();
        assertEquals("COMPLETED", carrom.get("status"));
        assertEquals("SRV-0006", map(carrom.get("winner")).get("memberCode"));

        Map<String, Object> detail = obj(get(RESIDENTS[0], "/api/tournaments/" + num(carrom.get("id"))).status(200));
        assertEquals(3L, num(detail.get("rounds")));
        List<Map<String, Object>> matches = maps(detail.get("matches"));
        assertEquals(7, matches.size());
        for (int i = 1; i < matches.size(); i++) {
            long prev = num(matches.get(i - 1).get("round")) * 100 + num(matches.get(i - 1).get("slot"));
            long cur = num(matches.get(i).get("round")) * 100 + num(matches.get(i).get("slot"));
            assertTrue(prev < cur, "ordered by round, slot");
        }
        assertTrue(matches.stream().allMatch(m -> m.get("winner") != null));
        get(RESIDENTS[0], "/api/tournaments/999999").status(404);
        get(RESIDENTS[0], "/api/tournaments/abc").status(404);
    }

    @Test
    void firstRoundSeedingIsDeterministicWithASeed() {
        List<Long> players = List.of(11L, 12L, 13L, 14L, 15L);
        List<Tournaments.Pairing> a = Tournaments.firstRound(players, new Random(42));
        List<Tournaments.Pairing> b = Tournaments.firstRound(players, new Random(42));
        assertEquals(a, b);
        assertEquals(4, a.size());
        assertEquals(3, a.stream().filter(p -> p.p2() == null).count());
        // Byes go to the last slots: match i meets players[m + i] only while that player exists.
        assertNotNull(a.get(0).p2());
        assertFalse(a.subList(1, 4).stream().anyMatch(p -> p.p2() != null));

        assertEquals(1, Tournaments.bracketSize(1));
        assertEquals(2, Tournaments.bracketSize(2));
        assertEquals(8, Tournaments.bracketSize(5));
        assertEquals(64, Tournaments.bracketSize(33));
        assertEquals(64, Tournaments.bracketSize(64));
    }
}
