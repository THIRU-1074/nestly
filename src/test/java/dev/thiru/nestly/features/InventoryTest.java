package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Kitchen / cleaning stock: moves, low-stock flags, purchase expenses and role scoping. */
class InventoryTest extends LaneCTest {

    private static double dec(Object o) {
        return ((Number) o).doubleValue();
    }

    private long itemId(String who, String name) {
        return list(get(who, "/api/inventory/items").status(200)).stream()
                .filter(i -> name.equals(i.get("name"))).map(i -> num(i.get("id"))).findFirst()
                .orElseThrow(() -> new AssertionError("no item " + name));
    }

    private Map<String, Object> move(String who, long item, Map<String, Object> body, int status) {
        return obj(post(who, "/api/inventory/items/" + item + "/moves", body).status(status));
    }

    @Test
    void demoStockAndSummary() {
        List<Map<String, Object>> all = list(get(MANAGER, "/api/inventory/items").status(200));
        assertEquals(16, all.size());
        assertEquals(10, all.stream().filter(i -> "FOOD".equals(i.get("category"))).count());
        List<Map<String, Object>> low = list(get(MANAGER, "/api/inventory/items?low=true").status(200));
        assertEquals(5, low.size());
        assertTrue(low.stream().allMatch(i -> Boolean.TRUE.equals(i.get("low"))));
        Map<String, Object> rice = all.stream().filter(i -> "Rice (ponni)".equals(i.get("name"))).findFirst().orElseThrow();
        assertEquals(42.0, dec(rice.get("quantity")));
        assertEquals(58L, num(rice.get("lastPurchaseCost")));
        assertEquals(false, rice.get("low"));
        assertEquals(4, list(get(MANAGER, "/api/inventory/items/" + num(rice.get("id")) + "/moves").status(200)).size());

        Map<String, Object> s = obj(get(OWNER, "/api/inventory/summary").status(200));
        assertEquals(3L, num(LaneA.get(s, "lowStock", "FOOD")));
        assertEquals(2L, num(LaneA.get(s, "lowStock", "CLEANING")));
        assertEquals(15740L, num(LaneA.get(s, "purchaseValueThisMonth", "FOOD")));
        assertEquals(4298L, num(LaneA.get(s, "purchaseValueThisMonth", "CLEANING")));
        assertEquals(15740L + 4298, num(s.get("purchaseTotalThisMonth")));

        Map<String, Object> dash = obj(get(OWNER, "/api/dashboard").status(200));
        assertEquals(5L, num(dash.get("lowStock")));
        assertEquals(3L, num(dash.get("lowStockFood")));
        Map<String, Object> kitchen = obj(get(KITCHEN, "/api/dashboard").status(200));
        assertEquals(3L, num(kitchen.get("lowStockFood")));
        assertFalse(kitchen.containsKey("lowStock"));
        assertFalse(kitchen.containsKey("monthExpenses"));
        assertFalse(kitchen.containsKey("billsDue"));
        Map<String, Object> resident = obj(get(R1, "/api/dashboard").status(200));
        assertFalse(resident.containsKey("lowStockFood"));
        assertFalse(resident.containsKey("monthExpenses"));
    }

    @Test
    void stockMathIsExactAndCannotGoNegative() {
        Map<String, Object> item = obj(post(KITCHEN, "/api/inventory/items",
                Map.of("name", "Paneer", "category", "FOOD", "unit", "kg", "quantity", 2.5, "reorderLevel", 1)).status(201));
        long id = num(item.get("id"));
        assertEquals(2.5, dec(item.get("quantity")));
        assertEquals(1.0, dec(item.get("reorderLevel")));
        assertNull(item.get("lastPurchaseCost"));

        assertEquals(1.75, dec(map(move(KITCHEN, id, Map.of("kind", "USE", "quantity", 0.75), 201).get("item")).get("quantity")));
        assertEquals(1.5, dec(map(move(KITCHEN, id, Map.of("kind", "WASTE", "quantity", 0.25, "note", "spoilt"), 201).get("item")).get("quantity")));
        // 0.1 + 0.2 style sums stay exact (thousandths).
        move(KITCHEN, id, Map.of("kind", "PURCHASE", "quantity", 0.1), 201);
        Map<String, Object> res = move(KITCHEN, id, Map.of("kind", "PURCHASE", "quantity", 0.2), 201);
        assertEquals(1.8, dec(map(res.get("item")).get("quantity")));
        assertEquals("PURCHASE", map(res.get("move")).get("kind"));
        assertEquals(0.2, dec(map(res.get("move")).get("delta")));
        assertEquals("SRV-0003", LaneA.get(map(res.get("move")), "by", "memberCode"));

        problem(post(KITCHEN, "/api/inventory/items/" + id + "/moves", Map.of("kind", "USE", "quantity", 2)), 409, "INSUFFICIENT_STOCK");
        problem(post(KITCHEN, "/api/inventory/items/" + id + "/moves", Map.of("kind", "WASTE", "quantity", 1.801)), 409, "INSUFFICIENT_STOCK");
        assertEquals(1.8, dec(obj(patch(KITCHEN, "/api/inventory/items/" + id, Map.of("reorderLevel", 1)).status(200)).get("quantity")));
        // Exactly everything is fine.
        assertEquals(0.0, dec(map(move(KITCHEN, id, Map.of("kind", "USE", "quantity", 1.8), 201).get("item")).get("quantity")));

        // ADJUST sets an absolute count (here up from 0; delta is the change).
        res = move(MANAGER, id, Map.of("kind", "ADJUST", "quantity", 1, "note", "Stock count"), 201);
        assertEquals(1.0, dec(map(res.get("item")).get("quantity")));
        assertEquals(1.0, dec(map(res.get("move")).get("delta")));
        assertEquals(true, map(res.get("item")).get("low")); // 1 <= reorder level 1
        res = move(MANAGER, id, Map.of("kind", "ADJUST", "quantity", 0.4), 201);
        assertEquals(-0.6, dec(map(res.get("move")).get("delta")), 1e-9);

        List<Map<String, Object>> moves = list(get(KITCHEN, "/api/inventory/items/" + id + "/moves").status(200));
        assertEquals(8, moves.size()); // opening ADJUST + 7
        assertEquals("ADJUST", moves.get(0).get("kind"));
        assertEquals("Opening stock", moves.get(moves.size() - 1).get("note"));
        assertEquals(2, list(get(KITCHEN, "/api/inventory/items/" + id + "/moves?limit=2").status(200)).size());
        assertTrue(errors(get(KITCHEN, "/api/inventory/items/" + id + "/moves?limit=0")).containsKey("limit"));

        assertTrue(errors(post(KITCHEN, "/api/inventory/items/" + id + "/moves", Map.of("kind", "USE", "quantity", 0.0001))).containsKey("quantity"));
        assertTrue(errors(post(KITCHEN, "/api/inventory/items/" + id + "/moves", Map.of("kind", "USE", "quantity", 0))).containsKey("quantity"));
        assertTrue(errors(post(KITCHEN, "/api/inventory/items/" + id + "/moves", Map.of("kind", "STEAL", "quantity", 1))).containsKey("kind"));
        assertTrue(errors(post(KITCHEN, "/api/inventory/items/" + id + "/moves", Map.of("kind", "USE", "quantity", 1, "unitCost", 5)))
                .containsKey("unitCost"));
        assertTrue(errors(patch(KITCHEN, "/api/inventory/items/" + id, Map.of("quantity", 5))).containsKey("quantity"));
        Map<String, Object> errs = errors(post(KITCHEN, "/api/inventory/items", Map.of("name", "X", "category", "FOOD", "unit", "tonne")));
        assertTrue(errs.containsKey("unit"));
        problem(post(KITCHEN, "/api/inventory/items", Map.of("name", "Paneer", "category", "FOOD", "unit", "kg")), 409, "CONFLICT");
    }

    @Test
    void purchaseWithRecordExpenseCreatesALinkedPaidExpense() {
        long dal = itemId(MANAGER, "Toor dal");
        Map<String, Object> res = move(MANAGER, dal, Map.of("kind", "PURCHASE", "quantity", 5, "unitCost", 130,
                "recordExpense", true, "method", "UPI", "note", "Top-up"), 201);
        Map<String, Object> mv = map(res.get("move"));
        assertEquals(650L, num(mv.get("totalCost")));
        assertEquals(130L, num(mv.get("unitCost")));
        long expenseId = num(mv.get("expenseId"));
        assertEquals(11.0, dec(map(res.get("item")).get("quantity")));
        assertEquals(130L, num(map(res.get("item")).get("lastPurchaseCost")));
        assertEquals(false, map(res.get("item")).get("low")); // 11 > 8

        Map<String, Object> e = list(get(MANAGER, "/api/manage/expenses?category=GROCERIES&from=2026-12-07").status(200)).stream()
                .filter(x -> num(x.get("id")) == expenseId).findFirst().orElseThrow();
        assertEquals("PAID", e.get("status"));
        assertEquals(650L, num(e.get("amount")));
        assertEquals("2026-12-07", e.get("paidOn"));
        assertEquals("UPI", e.get("method"));
        assertEquals(num(mv.get("id")), num(e.get("inventoryMoveId")));
        assertEquals("Purchase: Toor dal 5 kg", e.get("title"));
        // Linked to an inventory purchase: cannot be deleted.
        problem(delete(OWNER, "/api/manage/expenses/" + expenseId), 409, "CONFLICT");

        // totalCost only -> unit cost derived; CLEANING purchases are CLEANING_SUPPLIES.
        long bags = itemId(OWNER, "Garbage bags");
        mv = map(move(OWNER, bags, Map.of("kind", "PURCHASE", "quantity", 4, "totalCost", 380, "recordExpense", true), 201).get("move"));
        assertEquals(95L, num(mv.get("unitCost")));
        long bagsExpense = num(mv.get("expenseId"));
        assertTrue(list(get(OWNER, "/api/manage/expenses?category=CLEANING_SUPPLIES&from=2026-12-07").status(200)).stream()
                .anyMatch(x -> num(x.get("id")) == bagsExpense && num(x.get("amount")) == 380));

        // A purchase to record as an expense needs a cost; only purchases can be recorded.
        assertTrue(errors(post(MANAGER, "/api/inventory/items/" + dal + "/moves",
                Map.of("kind", "PURCHASE", "quantity", 1, "recordExpense", true))).containsKey("totalCost"));
        assertTrue(errors(post(MANAGER, "/api/inventory/items/" + dal + "/moves",
                Map.of("kind", "USE", "quantity", 1, "recordExpense", true))).containsKey("recordExpense"));
        // Without recordExpense no expense appears.
        int before = list(get(MANAGER, "/api/manage/expenses").status(200)).size();
        move(MANAGER, dal, Map.of("kind", "PURCHASE", "quantity", 1, "unitCost", 130), 201);
        assertEquals(before, list(get(MANAGER, "/api/manage/expenses").status(200)).size());
    }

    @Test
    void kitchenSeesFoodOnlyAndNoMoney() {
        List<Map<String, Object>> items = list(get(KITCHEN, "/api/inventory/items").status(200));
        assertEquals(10, items.size());
        assertTrue(items.stream().allMatch(i -> "FOOD".equals(i.get("category"))));
        assertEquals(10, list(get(KITCHEN, "/api/inventory/items?category=FOOD").status(200)).size());
        problem(get(KITCHEN, "/api/inventory/items?category=CLEANING"), 403, "FORBIDDEN");

        long cleaner = itemId(MANAGER, "Floor cleaner");
        long rice = itemId(KITCHEN, "Rice (ponni)");
        problem(get(KITCHEN, "/api/inventory/items/" + cleaner + "/moves"), 403, "FORBIDDEN");
        problem(post(KITCHEN, "/api/inventory/items/" + cleaner + "/moves", Map.of("kind", "USE", "quantity", 1)), 403, "FORBIDDEN");
        problem(patch(KITCHEN, "/api/inventory/items/" + cleaner, Map.of("reorderLevel", 1)), 403, "FORBIDDEN");
        problem(post(KITCHEN, "/api/inventory/items", Map.of("name", "Bleach", "category", "CLEANING", "unit", "L")), 403, "FORBIDDEN");
        problem(patch(KITCHEN, "/api/inventory/items/" + rice, Map.of("category", "CLEANING")), 403, "FORBIDDEN");
        problem(post(KITCHEN, "/api/inventory/items/" + rice + "/moves",
                Map.of("kind", "PURCHASE", "quantity", 5, "unitCost", 58, "recordExpense", true)), 403, "FORBIDDEN");

        // Food work is fine (a purchase without an expense).
        move(KITCHEN, rice, Map.of("kind", "PURCHASE", "quantity", 5, "unitCost", 58), 201);
        move(KITCHEN, rice, Map.of("kind", "USE", "quantity", 3.5), 201);
        assertEquals(43.5, dec(obj(patch(KITCHEN, "/api/inventory/items/" + rice, Map.of("reorderLevel", 20)).status(200)).get("quantity")));

        Map<String, Object> s = obj(get(KITCHEN, "/api/inventory/summary").status(200));
        assertEquals(List.of("FOOD"), List.copyOf(map(s.get("lowStock")).keySet()));
        assertEquals(List.of("FOOD"), List.copyOf(map(s.get("purchaseValueThisMonth")).keySet()));

        // No money pages for kitchen staff.
        problem(get(KITCHEN, "/api/manage/expenses"), 403, "FORBIDDEN");
        problem(post(KITCHEN, "/api/manage/expenses", Map.of("category", "GROCERIES", "title", "x", "amount", 1)), 403, "FORBIDDEN");
        problem(get(KITCHEN, "/api/manage/bills"), 403, "FORBIDDEN");
        problem(get(KITCHEN, "/api/manage/finance/summary"), 403, "FORBIDDEN");
        problem(get(KITCHEN, "/api/manage/utilities/meter-readings"), 403, "FORBIDDEN");
        String body = get(KITCHEN, "/api/inventory/items").text();
        assertFalse(body.contains("CLEANING"), body);
    }
}
