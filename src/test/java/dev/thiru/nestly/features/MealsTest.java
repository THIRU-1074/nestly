package dev.thiru.nestly.features;

import static dev.thiru.nestly.features.LaneA.get;
import static dev.thiru.nestly.features.LaneA.map;
import static dev.thiru.nestly.features.LaneA.num;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.TestApp;
import dev.thiru.nestly.features.meals.Meals;
import dev.thiru.nestly.features.pg.Pgs;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Meal attendance. The harness starts on Monday 2026-12-07 10:00 IST: today's breakfast (locks the
 * day before at 22:00) and lunch (09:30) are locked, dinner (16:00) is still open.
 */
class MealsTest {
    static final String TODAY = "2026-12-07";
    static final String TUE = "2026-12-08";

    TestApp t;

    @BeforeEach
    void up() {
        t = TestApp.start();
    }

    @AfterEach
    void down() {
        t.close();
    }

    private Map<String, Object> day(String tok, String date) {
        Map<String, Object> mine = map(t.as(tok, t.http().get("/api/meals/me?from=" + date + "&to=" + date)).expect(200));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> days = (List<Map<String, Object>>) mine.get("days");
        assertEquals(1, days.size());
        return days.get(0);
    }

    private static Map<String, Object> cell(Map<String, Object> day, String meal) {
        @SuppressWarnings("unchecked")
        Map<String, Object> c = (Map<String, Object>) get(day, "meals", meal);
        return c;
    }

    private static void assertCell(Map<String, Object> day, String meal, String status, String source, boolean locked) {
        Map<String, Object> c = cell(day, meal);
        assertEquals(status, c.get("status"), meal + " status in " + day);
        assertEquals(source, c.get("source"), meal + " source in " + day);
        assertEquals(locked, c.get("locked"), meal + " locked in " + day);
    }

    private static Map<String, Map<String, Boolean>> pattern(String weekday, String meal, boolean in) {
        Map<String, Map<String, Boolean>> p = new LinkedHashMap<>(Meals.allIn());
        p.get(weekday).put(meal, in);
        return p;
    }

    private Map<String, Object> headcountMeal(String kitchenTok, String date, String meal) {
        @SuppressWarnings("unchecked")
        Map<String, Object> m = (Map<String, Object>) get(
                map(t.as(kitchenTok, t.http().get("/api/meals/headcount?date=" + date)).expect(200)), "meals", meal);
        return m;
    }

    @Test
    void resolutionOrderLeaveOverridePatternDefault() {
        String r1 = t.login("SRV-0004");
        assertCell(day(r1, TUE), "LUNCH", "IN", "DEFAULT", false);

        t.as(r1, t.http().put("/api/meals/me/pattern").json(pattern("TUE", "LUNCH", false))).expect(200);
        assertCell(day(r1, TUE), "LUNCH", "OUT", "PATTERN", false);
        assertCell(day(r1, TUE), "DINNER", "IN", "PATTERN", false);

        Map<String, Object> ov = map(t.as(r1, t.http().put("/api/meals/me/override")
                .json(Map.of("date", TUE, "meal", "LUNCH", "status", "IN"))).expect(200));
        assertEquals(TUE, ov.get("date"));
        assertCell(ov, "LUNCH", "IN", "OVERRIDE", false);

        Map<String, Object> leave = map(t.as(r1, t.http().post("/api/meals/me/leaves")
                .json(Map.of("from", TUE, "to", TUE, "reason", "Trip"))).expect(201));
        Map<String, Object> d = day(r1, TUE);
        assertCell(d, "BREAKFAST", "OUT", "LEAVE", false);
        assertCell(d, "LUNCH", "OUT", "LEAVE", false);
        assertCell(d, "DINNER", "OUT", "LEAVE", false);

        t.as(r1, t.http().delete("/api/meals/me/leaves/" + LaneA.id(leave))).expect(204);
        assertCell(day(r1, TUE), "LUNCH", "IN", "OVERRIDE", false);

        // Demo WFH resident: lunch only on Mon/Fri.
        String r2 = t.login("SRV-0005");
        assertCell(day(r2, "2026-12-09"), "LUNCH", "OUT", "PATTERN", false);
    }

    @Test
    void lockedCellsRejectChangesAndIgnorePatternEdits() {
        String r1 = t.login("SRV-0004");
        String kitchen = t.login("SRV-0003");

        Map<String, Object> before = day(r1, TODAY);
        assertCell(before, "BREAKFAST", "IN", "DEFAULT", true);
        assertCell(before, "LUNCH", "IN", "DEFAULT", true);
        assertCell(before, "DINNER", "IN", "DEFAULT", false);
        assertEquals(6L, num(headcountMeal(kitchen, TODAY, "LUNCH").get("in")));

        for (String meal : List.of("BREAKFAST", "LUNCH")) {
            var r = t.as(r1, t.http().put("/api/meals/me/override").json(Map.of("date", TODAY, "meal", meal, "status", "OUT"))).send();
            assertEquals(409, r.status(), r.text());
            assertEquals("MEAL_LOCKED", r.jsonField("code"));
        }

        // Pattern: Monday entirely OUT. Locked breakfast/lunch keep their status; dinner follows.
        Map<String, Map<String, Boolean>> p = Meals.allIn();
        p.get("MON").replaceAll((k, v) -> false);
        t.as(r1, t.http().put("/api/meals/me/pattern").json(p)).expect(200);
        Map<String, Object> after = day(r1, TODAY);
        assertCell(after, "BREAKFAST", "IN", "DEFAULT", true);
        assertCell(after, "LUNCH", "IN", "DEFAULT", true);
        assertCell(after, "DINNER", "OUT", "PATTERN", false);
        int frozen = t.deps().db().queryOne(
                "SELECT COUNT(*) FROM meal_snapshots WHERE member_id = ? AND date = ?", rs -> rs.getInt(1),
                LaneA.memberId(t, "SRV-0004"), TODAY).orElseThrow();
        assertEquals(2, frozen, "breakfast and lunch were frozen before the pattern changed");

        // The kitchen still counts r1 for lunch (from the snapshot) but not for dinner.
        Map<String, Object> lunch = headcountMeal(kitchen, TODAY, "LUNCH");
        assertEquals(6L, num(lunch.get("in")));
        assertEquals(true, lunch.get("locked"));
        Map<String, Object> dinner = headcountMeal(kitchen, TODAY, "DINNER");
        assertEquals(5L, num(dinner.get("in")));
        assertEquals(1L, num(dinner.get("out")));
        assertEquals(6L, num(dinner.get("total")));
        assertEquals(false, dinner.get("locked"));
        assertTrue(dinner.get("outList").toString().contains("SRV-0004"), dinner.toString());

        // After the dinner cut-off, the cell is frozen too: re-enabling Monday does not bring r1 back.
        t.clock().set(Instant.parse("2026-12-07T11:00:00Z")); // 16:30 IST
        var locked = t.as(r1, t.http().put("/api/meals/me/override").json(Map.of("date", TODAY, "meal", "DINNER", "status", "IN"))).send();
        assertEquals(409, locked.status());
        assertEquals("MEAL_LOCKED", locked.jsonField("code"));
        t.as(r1, t.http().put("/api/meals/me/pattern").json(Meals.allIn())).expect(200);
        assertCell(day(r1, TODAY), "DINNER", "OUT", "PATTERN", true);
        assertEquals(1L, num(headcountMeal(kitchen, TODAY, "DINNER").get("out")));
        // Tomorrow is unlocked and follows the restored pattern.
        assertCell(day(r1, TUE), "DINNER", "IN", "PATTERN", false);
    }

    @Test
    void leaveMarksMealsOutButKeepsLockedOnes() {
        String r5 = t.login("SRV-0008");
        String kitchen = t.login("SRV-0003");
        t.as(r5, t.http().post("/api/meals/me/leaves").json(Map.of("from", TODAY, "to", "2026-12-09", "reason", "Home"))).expect(201);

        Map<String, Object> today = day(r5, TODAY);
        assertCell(today, "BREAKFAST", "IN", "DEFAULT", true);
        assertCell(today, "LUNCH", "IN", "DEFAULT", true);
        assertCell(today, "DINNER", "OUT", "LEAVE", false);
        Map<String, Object> tue = day(r5, TUE);
        for (String meal : Meals.MEALS) {
            assertCell(tue, meal, "OUT", "LEAVE", false);
            assertTrue(headcountMeal(kitchen, TUE, meal).get("outList").toString().contains("SRV-0008"));
        }
        assertTrue(t.as(r5, t.http().get("/api/meals/me/leaves")).expect(200).text().contains("2026-12-09"));

        t.as(r5, t.http().post("/api/meals/me/leaves").json(Map.of("from", "2026-12-10", "to", "2026-12-09"))).expect(422);
        t.as(r5, t.http().post("/api/meals/me/leaves").json(Map.of("from", "2026-12-10", "to", "2027-02-10"))).expect(422);
        t.as(r5, t.http().post("/api/meals/me/leaves").json(Map.of("from", "2026-12-01", "to", "2026-12-06"))).expect(422);
        // Kitchen staff are not eaters.
        t.as(kitchen, t.http().post("/api/meals/me/leaves").json(Map.of("from", TUE, "to", TUE))).expect(403);
    }

    @Test
    void myMealsRangeAndHeadcountAccess() {
        String r1 = t.login("SRV-0004");
        Map<String, Object> mine = map(t.as(r1, t.http().get("/api/meals/me")).expect(200));
        assertEquals(7, ((List<?>) mine.get("days")).size());
        assertEquals(TODAY, get(((List<?>) mine.get("days")).get(0), "date"));
        assertEquals("09:30", get(mine, "cutoffs", "LUNCH", "time"));
        assertEquals(true, get(mine, "pattern", "MON", "LUNCH"));
        t.as(r1, t.http().get("/api/meals/me?from=2026-12-01&to=2027-01-15")).expect(422);
        t.as(r1, t.http().get("/api/meals/headcount")).expect(403);
        t.as(r1, t.http().get("/api/meals/stats")).expect(403);
        t.as(r1, t.http().put("/api/meals/me/pattern").json(Map.of("FUNDAY", Map.of("LUNCH", true)))).expect(422);
    }

    @Test
    void statsCountFrozenOutPlates() {
        String kitchen = t.login("SRV-0003");
        Map<String, Object> s = map(t.as(kitchen, t.http().get("/api/meals/stats?days=30")).expect(200));
        long plates = num(s.get("platesSkipped"));
        assertTrue(plates > 0, s.toString());
        assertEquals(plates * 70, num(s.get("estimatedSavings")));
        long byMeal = num(get(s, "byMeal", "BREAKFAST")) + num(get(s, "byMeal", "LUNCH")) + num(get(s, "byMeal", "DINNER"));
        assertEquals(plates, byMeal);
        assertEquals(30L, num(s.get("days")));
    }

    @Test
    void scheduledSnapshotFreezesEveryEater() {
        Meals meals = new Meals(t.deps(), new Pgs(t.deps()));
        long srv = LaneA.pgId(t, "SRV-0001");
        String count = "SELECT COUNT(*) FROM meal_snapshots WHERE pg_id = ? AND date = ?";
        meals.snapshotJob();
        assertEquals(12, t.deps().db().queryOne(count, rs -> rs.getInt(1), srv, TODAY).orElseThrow(), "6 eaters x breakfast+lunch");
        assertEquals(0, t.deps().db().queryOne(count, rs -> rs.getInt(1), srv, TUE).orElseThrow());
        t.clock().set(Instant.parse("2026-12-07T17:00:00Z")); // 22:30 IST: tomorrow's breakfast locked
        meals.snapshotJob();
        assertEquals(18, t.deps().db().queryOne(count, rs -> rs.getInt(1), srv, TODAY).orElseThrow());
        assertEquals(6, t.deps().db().queryOne(count, rs -> rs.getInt(1), srv, TUE).orElseThrow());
        meals.snapshotJob(); // idempotent
        assertEquals(6, t.deps().db().queryOne(count, rs -> rs.getInt(1), srv, TUE).orElseThrow());
    }
}
