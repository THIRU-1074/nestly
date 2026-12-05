package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Residents locked out of lane C, cross-PG ids are 404, no PII, and room tags. */
class LaneCSecurityTest extends LaneCTest {

    private long anyId(String who, String path) {
        return num(list(get(who, path).status(200)).get(0).get("id"));
    }

    @Test
    void residentsAreBlockedFromBillsExpensesInventoryAndUtilities() {
        long bill = anyId(MANAGER, "/api/manage/bills");
        long expense = anyId(MANAGER, "/api/manage/expenses");
        long item = anyId(MANAGER, "/api/inventory/items");
        for (String who : List.of(R1, GRN_R1)) {
            for (String path : List.of("/api/manage/bills", "/api/manage/bills/month", "/api/manage/expenses",
                    "/api/manage/finance/summary", "/api/inventory/items", "/api/inventory/summary",
                    "/api/inventory/items/" + item + "/moves", "/api/manage/utilities/meter-readings")) {
                problem(get(who, path), 403, "FORBIDDEN");
            }
            problem(post(who, "/api/manage/bills", Map.of("name", "x", "category", "OTHER", "dueDay", 1)), 403, "FORBIDDEN");
            problem(patch(who, "/api/manage/bills/" + bill, Map.of("name", "x")), 403, "FORBIDDEN");
            problem(post(who, "/api/manage/bills/" + bill + "/record", Map.of("period", "2026-12", "amount", 1)), 403, "FORBIDDEN");
            problem(post(who, "/api/manage/expenses", Map.of("category", "OTHER", "title", "x", "amount", 1)), 403, "FORBIDDEN");
            problem(patch(who, "/api/manage/expenses/" + expense, Map.of("amount", 1)), 403, "FORBIDDEN");
            problem(delete(who, "/api/manage/expenses/" + expense), 403, "FORBIDDEN");
            problem(post(who, "/api/inventory/items", Map.of("name", "x", "category", "FOOD", "unit", "kg")), 403, "FORBIDDEN");
            problem(patch(who, "/api/inventory/items/" + item, Map.of("name", "x")), 403, "FORBIDDEN");
            problem(post(who, "/api/inventory/items/" + item + "/moves", Map.of("kind", "USE", "quantity", 1)), 403, "FORBIDDEN");
            problem(put(who, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12", "readings", List.of())), 403, "FORBIDDEN");
            problem(post(who, "/api/manage/utilities/electricity/generate", Map.of("period", "2026-12", "dryRun", true)), 403, "FORBIDDEN");
        }
        // The platform admin is not a PG member either.
        String admin = t.loginPlatformAdmin();
        assertEquals(403, t.as(admin, t.http().get("/api/inventory/items")).send().status());
        assertEquals(403, t.as(admin, t.http().get("/api/manage/expenses")).send().status());
    }

    @Test
    void otherPgIdsAre404() {
        long bill = anyId(MANAGER, "/api/manage/bills");
        long expense = anyId(MANAGER, "/api/manage/expenses");
        long item = anyId(MANAGER, "/api/inventory/items");
        long room = roomId(MANAGER, "A-101");

        problem(patch(GRN_OWNER, "/api/manage/bills/" + bill, Map.of("name", "Hijack")), 404, "NOT_FOUND");
        problem(post(GRN_OWNER, "/api/manage/bills/" + bill + "/record", Map.of("period", "2027-03", "amount", 10)), 404, "NOT_FOUND");
        problem(patch(GRN_OWNER, "/api/manage/expenses/" + expense, Map.of("status", "PAID")), 404, "NOT_FOUND");
        problem(delete(GRN_OWNER, "/api/manage/expenses/" + expense), 404, "NOT_FOUND");
        problem(patch(GRN_OWNER, "/api/inventory/items/" + item, Map.of("reorderLevel", 1)), 404, "NOT_FOUND");
        problem(get(GRN_OWNER, "/api/inventory/items/" + item + "/moves"), 404, "NOT_FOUND");
        problem(post(GRN_OWNER, "/api/inventory/items/" + item + "/moves", Map.of("kind", "ADJUST", "quantity", 0)), 404, "NOT_FOUND");
        problem(put(GRN_OWNER, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12",
                "readings", List.of(Map.of("roomId", room, "opening", 0, "closing", 10)))), 404, "NOT_FOUND");
        problem(patch(GRN_OWNER, "/api/manage/rooms/" + room, Map.of("tags", List.of("HACKED"))), 404, "NOT_FOUND");

        // Nothing changed, and GRN's lists hold only GRN data.
        assertEquals(0, t.deps().db().queryOne("SELECT COUNT(*) FROM meter_readings WHERE period = '2026-12'", rs -> rs.getInt(1)).orElseThrow());
        assertTrue(list(get(GRN_OWNER, "/api/manage/bills").status(200)).isEmpty());
        assertEquals(4, list(get(GRN_OWNER, "/api/manage/expenses").status(200)).size());
        assertTrue(list(get(GRN_OWNER, "/api/inventory/items").status(200)).isEmpty());
        assertEquals(1, list(get(GRN_OWNER, "/api/manage/utilities/meter-readings").status(200)).size());
        for (String path : List.of("/api/manage/expenses", "/api/manage/bills/month", "/api/manage/utilities/meter-readings",
                "/api/inventory/summary", "/api/rooms")) {
            assertFalse(get(GRN_OWNER, path).text().contains("SRV"), path);
        }
    }

    @Test
    void lineCResponsesCarryNoPii() {
        long item = anyId(KITCHEN, "/api/inventory/items"); // a FOOD item
        List<String> bodies = new ArrayList<>();
        bodies.add(get(MANAGER, "/api/manage/expenses").text());
        bodies.add(get(MANAGER, "/api/manage/bills/month").text());
        bodies.add(get(MANAGER, "/api/inventory/items/" + item + "/moves").text());
        bodies.add(get(KITCHEN, "/api/inventory/items/" + item + "/moves").text());
        bodies.add(post(MANAGER, "/api/manage/utilities/electricity/generate", Map.of("period", "2026-11", "dryRun", true)).text());
        bodies.add(get(MANAGER, "/api/manage/audit?limit=500").text());
        for (String b : bodies) {
            assertFalse(b.contains("9840"), b);
            assertFalse(b.contains("@example.com"), b);
            assertFalse(b.contains("Aadhaar"), b);
        }
        assertTrue(bodies.get(0).contains("\"memberCode\":\"SRV-0002\""));
    }

    @Test
    void roomTagsAreNormalizedAndFilterable() {
        Map<String, Object> room = obj(post(MANAGER, "/api/manage/rooms", Map.of("label", "C-301", "floor", 3, "kind", "AC",
                "capacity", 2, "rentPerBed", 9000, "tags", List.of("attached bath", " Balcony ", "BALCONY", "wifi-strong", "Sea view!")))
                .status(201));
        assertEquals(List.of("ATTACHED_BATH", "BALCONY", "WIFI_STRONG", "SEA_VIEW"), strings(room.get("tags")));
        long id = num(room.get("id"));

        // Omitted tags are kept; an empty list clears; renaming keeps them.
        assertEquals(4, strings(obj(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("rentPerBed", 9500)).status(200)).get("tags")).size());
        assertEquals(List.of("GEYSER"), strings(obj(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("tags", List.of("geyser"))).status(200)).get("tags")));
        assertTrue(strings(obj(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("tags", List.of())).status(200)).get("tags")).isEmpty());

        List<String> eleven = new ArrayList<>();
        for (int i = 0; i < 11; i++) {
            eleven.add("TAG_" + i);
        }
        assertTrue(errors(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("tags", eleven))).containsKey("tags"));
        // Duplicates collapse before the limit applies.
        List<String> dupes = new ArrayList<>(eleven.subList(0, 10));
        dupes.add("tag 0");
        assertEquals(10, strings(obj(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("tags", dupes)).status(200)).get("tags")).size());
        assertTrue(errors(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("tags", List.of("A".repeat(25))))).containsKey("tags"));
        assertTrue(errors(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("tags", List.of("!!!")))).containsKey("tags"));
        assertEquals(24, ((String) strings(obj(patch(MANAGER, "/api/manage/rooms/" + id, Map.of("tags", List.of("B".repeat(24)))).status(200))
                .get("tags")).get(0)).length());

        // Filters (any member): demo tags A-101 and B-202 have BALCONY; AC rooms are A-101, B-201 (+ C-301).
        List<Map<String, Object>> balcony = list(get(R1, "/api/rooms?tag=balcony").status(200));
        assertEquals(List.of("A-101", "B-202"), balcony.stream().map(r -> r.get("label")).toList());
        assertEquals(List.of("A-101"), list(get(R1, "/api/rooms?kind=AC&tag=BALCONY").status(200)).stream().map(r -> r.get("label")).toList());
        assertEquals(List.of("A-101", "B-201", "C-301"), list(get(R1, "/api/rooms?kind=AC").status(200)).stream().map(r -> r.get("label")).toList());
        assertEquals(2, list(get(R1, "/api/rooms?kind=NON_AC").status(200)).size());
        assertTrue(list(get(R1, "/api/rooms?tag=ROOFTOP").status(200)).isEmpty());
        assertTrue(errors(get(R1, "/api/rooms?kind=COOL")).containsKey("kind"));
        assertTrue(strings(list(get(R1, "/api/rooms").status(200)).get(0).get("tags")).contains("ATTACHED_BATH"));
        // GRN filters see only GRN rooms.
        assertEquals(List.of("G-1"), list(get(GRN_OWNER, "/api/rooms?tag=ATTACHED_BATH").status(200)).stream().map(r -> r.get("label")).toList());
    }
}
