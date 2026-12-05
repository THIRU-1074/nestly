package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Recurring bills, expenses and the finance summary. */
class FinanceTest extends LaneCTest {

    private Map<String, Object> billRow(String period, String name) {
        return list(get(MANAGER, "/api/manage/bills/month?period=" + period).status(200)).stream()
                .filter(r -> name.equals(map(r.get("bill")).get("name")))
                .findFirst().orElseThrow();
    }

    private long billId(String name) {
        return list(get(MANAGER, "/api/manage/bills").status(200)).stream()
                .filter(b -> name.equals(b.get("name"))).map(b -> num(b.get("id"))).findFirst().orElseThrow();
    }

    @Test
    void demoBillMonthShowsRecordedDueAndOverdue() {
        List<Map<String, Object>> bills = list(get(OWNER, "/api/manage/bills").status(200));
        assertEquals(5, bills.size());
        Map<String, Object> tneb = bills.stream().filter(b -> "TNEB connection".equals(b.get("name"))).findFirst().orElseThrow();
        assertTrue(((String) tneb.get("accountRef")).contains("0421-118-3392"));
        assertEquals("ELECTRICITY", tneb.get("category"));

        List<Map<String, Object>> dec = list(get(MANAGER, "/api/manage/bills/month").status(200)); // default: this month
        assertEquals(5, dec.size());
        Map<String, Object> lpg = billRow("2026-12", "Indane LPG");
        assertEquals("DUE", lpg.get("status"));
        assertEquals("2026-12-20", lpg.get("dueDate"));
        assertNull(lpg.get("expense"));
        Map<String, Object> water = billRow("2026-12", "Metro water");
        assertEquals("RECORDED", water.get("status"));
        assertEquals("UNPAID", map(water.get("expense")).get("status"));
        assertEquals("RECORDED", billRow("2026-12", "TNEB connection").get("status"));
        assertTrue(list(get(MANAGER, "/api/manage/bills/month?period=2026-11").status(200)).stream()
                .allMatch(r -> "RECORDED".equals(r.get("status"))));
        assertTrue(list(get(MANAGER, "/api/manage/bills/month?period=2026-10").status(200)).stream()
                .allMatch(r -> "OVERDUE".equals(r.get("status"))));
        assertEquals(1L, num(obj(get(OWNER, "/api/dashboard").status(200)).get("billsDue")));
    }

    @Test
    void aBillIsRecordedOncePerPeriod() {
        long lpg = billId("Indane LPG");
        Map<String, Object> e = obj(post(MANAGER, "/api/manage/bills/" + lpg + "/record",
                Map.of("period", "2026-12", "amount", 3800, "paidOn", "2026-12-07", "method", "CASH", "note", "2 cylinders")).status(201));
        assertEquals("PAID", e.get("status"));
        assertEquals("GAS", e.get("category"));
        assertEquals(lpg, num(e.get("billId")));
        assertEquals("2026-12", e.get("period"));
        assertEquals("2026-12-07", e.get("paidOn"));
        assertEquals("Indane LPG - Dec 2026", e.get("title"));
        assertEquals("SRV-0002", map(e.get("createdBy")).get("memberCode"));

        problem(post(OWNER, "/api/manage/bills/" + lpg + "/record", Map.of("period", "2026-12", "amount", 100)), 409, "CONFLICT");
        assertEquals("RECORDED", billRow("2026-12", "Indane LPG").get("status"));
        assertEquals(0L, num(obj(get(OWNER, "/api/dashboard").status(200)).get("billsDue")));
        assertEquals(1, audits("BILL_RECORDED"));

        // A different period is fine; without paidOn/method it is recorded as UNPAID.
        Map<String, Object> jan = obj(post(MANAGER, "/api/manage/bills/" + lpg + "/record", Map.of("period", "2027-01", "amount", 3700)).status(201));
        assertEquals("UNPAID", jan.get("status"));
        assertNull(jan.get("paidOn"));

        // A new bill due on the 3rd is already overdue on the 7th; inactive bills drop out of the month view.
        long hk = num(obj(post(OWNER, "/api/manage/bills", Map.of("name", "Housekeeping staff", "category", "SALARY",
                "amountEstimate", 9000, "dueDay", 3)).status(201)).get("id"));
        assertEquals("OVERDUE", billRow("2026-12", "Housekeeping staff").get("status"));
        assertEquals(1L, num(obj(get(OWNER, "/api/dashboard").status(200)).get("billsDue")));
        assertEquals(false, obj(patch(OWNER, "/api/manage/bills/" + hk, Map.of("active", false)).status(200)).get("active"));
        assertEquals(0L, num(obj(get(OWNER, "/api/dashboard").status(200)).get("billsDue")));

        Map<String, Object> errs = errors(post(OWNER, "/api/manage/bills", Map.of("name", "", "category", "FOOD", "dueDay", 29)));
        assertTrue(errs.keySet().containsAll(List.of("name", "category", "dueDay")), errs.toString());
        assertTrue(errors(post(MANAGER, "/api/manage/bills/" + lpg + "/record", Map.of("period", "2027-02", "amount", 0))).containsKey("amount"));
        assertTrue(errors(post(MANAGER, "/api/manage/bills/" + lpg + "/record",
                Map.of("period", "2027-02", "amount", 10, "paidOn", "2026-12-31"))).containsKey("paidOn"));
    }

    @Test
    void expensesCreateMarkPaidFilterAndDelete() {
        long monthBefore = num(obj(get(OWNER, "/api/dashboard").status(200)).get("monthExpenses"));
        assertEquals(43278L, monthBefore);

        Map<String, Object> e = obj(post(MANAGER, "/api/manage/expenses", Map.of("category", "OTHER", "title", "Generator diesel",
                "vendor", "HP Petrol Bunk", "amount", 1200, "expenseDate", "2026-12-06", "status", "UNPAID", "method", "UPI")).status(201));
        long id = num(e.get("id"));
        assertEquals("UNPAID", e.get("status"));
        assertNull(e.get("paidOn"));
        assertNull(e.get("method"));
        assertEquals(monthBefore, num(obj(get(OWNER, "/api/dashboard").status(200)).get("monthExpenses")));

        Map<String, Object> paid = obj(patch(OWNER, "/api/manage/expenses/" + id, Map.of("status", "PAID", "method", "UPI")).status(200));
        assertEquals("PAID", paid.get("status"));
        assertEquals("2026-12-07", paid.get("paidOn"));
        assertEquals("UPI", paid.get("method"));
        assertEquals(monthBefore + 1200, num(obj(get(OWNER, "/api/dashboard").status(200)).get("monthExpenses")));
        assertEquals(1, audits("EXPENSE_UPDATED"));

        // Defaults: PAID on the expense date.
        Map<String, Object> d = obj(post(MANAGER, "/api/manage/expenses",
                Map.of("category", "MAINTENANCE", "title", "Geyser coil", "amount", 650, "expenseDate", "2026-12-02")).status(201));
        assertEquals("PAID", d.get("status"));
        assertEquals("2026-12-02", d.get("paidOn"));

        List<Map<String, Object>> salary = list(get(MANAGER, "/api/manage/expenses?category=SALARY&from=2026-12-01&to=2026-12-31").status(200));
        assertEquals(1, salary.size());
        assertEquals(15000L, num(salary.get(0).get("amount")));
        List<Map<String, Object>> unpaid = list(get(MANAGER, "/api/manage/expenses?status=UNPAID").status(200));
        assertEquals(1, unpaid.size());
        assertEquals("Metro water - Dec 2026", unpaid.get(0).get("title"));
        assertTrue(errors(get(MANAGER, "/api/manage/expenses?category=FOOD")).containsKey("category"));
        assertTrue(errors(get(MANAGER, "/api/manage/expenses?from=yesterday")).containsKey("from"));

        Map<String, Object> errs = errors(post(MANAGER, "/api/manage/expenses",
                Map.of("category", "TOYS", "title", " ", "amount", 0, "method", "BITCOIN")));
        assertTrue(errs.keySet().containsAll(List.of("category", "title", "amount", "method")), errs.toString());

        delete(OWNER, "/api/manage/expenses/" + id).status(204);
        get(MANAGER, "/api/manage/expenses").status(200);
        problem(patch(OWNER, "/api/manage/expenses/" + id, Map.of("amount", 5)), 404, "NOT_FOUND");
        assertEquals(1, audits("EXPENSE_DELETED"));
        assertTrue(t.deps().db().queryOne("SELECT detail FROM audit_log WHERE action = 'EXPENSE_DELETED'", rs -> rs.getString(1))
                .orElseThrow().contains("Generator diesel"));
    }

    @Test
    void billFilesMustBeUploadedByAnAdminOfThePg() {
        long residentFile = LaneA.file(t, R1);
        long ownerFile = LaneA.file(t, OWNER);
        long grnFile = LaneA.file(t, GRN_OWNER);
        Map<String, Object> base = new HashMap<>(Map.of("category", "WATER", "title", "Tanker", "amount", 700));
        base.put("billFileId", residentFile);
        assertTrue(errors(post(MANAGER, "/api/manage/expenses", base)).containsKey("billFileId"));
        base.put("billFileId", grnFile);
        assertTrue(errors(post(MANAGER, "/api/manage/expenses", base)).containsKey("billFileId"));
        base.put("billFileId", ownerFile);
        Map<String, Object> ok = obj(post(MANAGER, "/api/manage/expenses", base).status(201));
        assertEquals(ownerFile, num(ok.get("billFileId")));
        // The manager can then open it (admins read any file of their PG).
        get(MANAGER, "/api/files/" + ownerFile).status(200);

        long lpg = billId("Indane LPG");
        assertTrue(errors(post(MANAGER, "/api/manage/bills/" + lpg + "/record",
                Map.of("period", "2026-12", "amount", 3800, "billFileId", residentFile))).containsKey("billFileId"));
        // The failed attempt recorded nothing.
        assertEquals("DUE", billRow("2026-12", "Indane LPG").get("status"));
    }

    @Test
    void summaryAddsUpPerMonthAndTotals() {
        Map<String, Object> s = obj(get(OWNER, "/api/manage/finance/summary?from=2026-11&to=2026-12").status(200));
        List<Map<String, Object>> months = maps(s.get("months"));
        assertEquals(2, months.size());
        Map<String, Object> nov = months.get(0);
        Map<String, Object> dec = months.get(1);
        assertEquals("2026-11", nov.get("period"));

        // Income: last month's EB (378 + 378 + 549, paid 30 Nov); this month Arjun's approved rent.
        assertEquals(1305L, num(LaneA.get(nov, "income", "eb")));
        assertEquals(0L, num(LaneA.get(nov, "income", "rent")));
        assertEquals(1305L, num(LaneA.get(nov, "income", "total")));
        assertEquals(8500L, num(LaneA.get(dec, "income", "rent")));
        assertEquals(8500L, num(LaneA.get(dec, "income", "total")));

        // Expenses by paid-on month (cash basis); the unpaid water bill is not in December.
        assertEquals(6240L, num(LaneA.get(nov, "expenses", "ELECTRICITY")));
        assertEquals(2350L, num(LaneA.get(nov, "expenses", "MAINTENANCE")));
        assertEquals(15740L, num(LaneA.get(nov, "expenses", "GROCERIES")));
        assertEquals(4298L, num(LaneA.get(nov, "expenses", "CLEANING_SUPPLIES")));
        assertEquals(0L, num(LaneA.get(dec, "expenses", "WATER")));
        assertEquals(0L, num(LaneA.get(dec, "expenses", "RENT_LEASE")));
        assertEquals(55818L, num(nov.get("expenseTotal")));
        assertEquals(43278L, num(dec.get("expenseTotal")));
        assertEquals(1305L - 55818, num(nov.get("net")));
        assertEquals(8500L - 43278, num(dec.get("net")));
        assertEquals(11, map(nov.get("expenses")).size());

        Map<String, Object> totals = map(s.get("totals"));
        assertEquals(1305L + 8500, num(LaneA.get(totals, "income", "total")));
        assertEquals(55818L + 43278, num(totals.get("expenseTotal")));
        assertEquals(1305L + 8500 - 55818 - 43278, num(totals.get("net")));
        assertEquals(15000L * 2, num(LaneA.get(totals, "expenses", "SALARY")));
        assertEquals(num(obj(get(OWNER, "/api/dashboard").status(200)).get("outstandingRent")), num(totals.get("outstandingDues")));
        assertEquals(42500L, num(totals.get("outstandingDues")));
        assertEquals(900L, num(totals.get("unpaidExpenses")));

        // Approve Karthik's pending rent (paid 6 Dec) and add an extra-charge payment: income moves by exactly that.
        long pending = num(list(get(MANAGER, "/api/manage/rent/payments?status=PENDING").status(200)).get(0).get("id"));
        post(OWNER, "/api/manage/rent/payments/" + pending + "/approve", Map.of()).status(200);
        post(OWNER, "/api/manage/expenses", Map.of("category", "RENT_LEASE", "title", "Building lease", "amount", 40000,
                "expenseDate", "2026-12-05")).status(201);
        Map<String, Object> after = obj(get(OWNER, "/api/manage/finance/summary?from=2026-11&to=2026-12").status(200));
        Map<String, Object> dec2 = maps(after.get("months")).get(1);
        assertEquals(17000L, num(LaneA.get(dec2, "income", "rent")));
        assertEquals(40000L, num(LaneA.get(dec2, "expenses", "RENT_LEASE")));
        assertEquals(17000L - 43278 - 40000, num(dec2.get("net")));
        assertEquals(42500L - 8500, num(LaneA.get(after, "totals", "outstandingDues")));

        // Defaults to the last 6 months ending this month; validation.
        Map<String, Object> def = obj(get(OWNER, "/api/manage/finance/summary").status(200));
        assertEquals("2026-07", def.get("from"));
        assertEquals("2026-12", def.get("to"));
        assertEquals(6, maps(def.get("months")).size());
        assertTrue(errors(get(OWNER, "/api/manage/finance/summary?from=2026-12&to=2026-11")).containsKey("from"));
        assertTrue(errors(get(OWNER, "/api/manage/finance/summary?from=2024-01&to=2026-12")).containsKey("to"));

        // GRN sees only its own money.
        Map<String, Object> grn = obj(get(GRN_OWNER, "/api/manage/finance/summary?from=2026-11&to=2026-12").status(200));
        assertEquals(4820L, num(LaneA.get(maps(grn.get("months")).get(0), "expenses", "ELECTRICITY")));
        assertEquals(0L, num(LaneA.get(grn, "totals", "income", "total")));
        assertFalse(get(GRN_OWNER, "/api/manage/finance/summary").text().contains("SRV-"));
    }
}
