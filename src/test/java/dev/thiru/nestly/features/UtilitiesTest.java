package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Utility policy, meter readings and EB / internet charge generation. */
class UtilitiesTest extends LaneCTest {

    private Map<String, Object> row(List<Map<String, Object>> rows, String label) {
        return rows.stream().filter(r -> label.equals(r.get("roomLabel"))).findFirst().orElseThrow();
    }

    private Map<String, Object> line(Map<String, Object> res, String memberCode) {
        return maps(res.get("lines")).stream()
                .filter(l -> memberCode.equals(map(l.get("member")).get("memberCode")))
                .findFirst().orElseThrow(() -> new AssertionError("no line for " + memberCode + ": " + res));
    }

    private Map<String, Object> generate(String who, String utility, Map<String, Object> body) {
        return obj(post(who, "/api/manage/utilities/" + utility + "/generate", body).status(200));
    }

    @Test
    void demoHasLastMonthsReadingsAndPaidEbDues() {
        Map<String, Object> s = obj(get(R1, "/api/pg/settings").status(200));
        assertEquals("METERED_PER_ROOM", get0(s, "utilities", "electricity", "mode"));
        assertEquals(9L, num(get0(s, "utilities", "electricity", "ratePerUnit")));
        assertEquals("AC_ROOMS", get0(s, "utilities", "electricity", "appliesTo"));
        assertEquals("INCLUDED", get0(s, "utilities", "internet", "mode"));
        assertEquals("FIXED_PER_RESIDENT", get0(obj(get(GRN_OWNER, "/api/pg/settings").status(200)), "utilities", "internet", "mode"));

        // Default period is last month.
        List<Map<String, Object>> nov = list(get(MANAGER, "/api/manage/utilities/meter-readings").status(200));
        assertEquals(4, nov.size());
        Map<String, Object> a101 = row(nov, "A-101");
        assertEquals(4120L, num(a101.get("opening")));
        assertEquals(4204L, num(a101.get("closing")));
        assertEquals(84L, num(a101.get("units")));
        assertEquals(true, a101.get("recorded"));
        assertEquals(true, a101.get("billable"));
        assertEquals(2L, num(a101.get("residents")));
        Map<String, Object> b202 = row(nov, "B-202");
        assertEquals(false, b202.get("recorded"));
        assertEquals(false, b202.get("billable"));
        assertNull(b202.get("closing"));

        // This month: unrecorded, opening defaults to last month's closing.
        List<Map<String, Object>> dec = list(get(MANAGER, "/api/manage/utilities/meter-readings?period=2026-12").status(200));
        assertEquals(4204L, num(row(dec, "A-101").get("opening")));
        assertNull(row(dec, "A-101").get("closing"));
        assertNull(row(dec, "A-102").get("opening"));

        // 84 units x Rs 9 = 756 / 2 = 378 each; B-201 61 x 9 = 549.
        assertEquals(Map.of(R1, 378, R2, 378, R5, 549), dues("EB", "2026-11"));
        List<Map<String, Object>> ebDues = list(get(MANAGER, "/api/manage/rent/dues?period=2026-11").status(200)).stream()
                .filter(d -> "EB".equals(d.get("kind"))).toList();
        assertEquals(3, ebDues.size());
        assertTrue(ebDues.stream().allMatch(d -> "PAID".equals(d.get("status"))));
        assertTrue(ebDues.stream().anyMatch(d -> ((String) d.get("note")).contains("84 units × ₹9")), ebDues.toString());
        assertEquals("2026-12-05", ebDues.get(0).get("dueDate")); // billed in arrears: next month's rent due day
        // Rent dues report their kind too.
        assertTrue(list(get(MANAGER, "/api/manage/rent/dues?period=2026-12").status(200)).stream()
                .allMatch(d -> "RENT".equals(d.get("kind"))));
    }

    private static Object get0(Map<String, Object> m, String... path) {
        return LaneA.get(m, path);
    }

    @Test
    void meteredSplitRoundsUpPerPersonAndIsIdempotent() {
        // A-101: opening defaults to 4204, 85 units x 9 = 765 / 2 = 382.5 -> 383 each. B-201: 59 x 9 = 531.
        List<Map<String, Object>> saved = list(put(MANAGER, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12",
                "readings", List.of(Map.of("roomId", roomId(MANAGER, "A-101"), "closing", 4289),
                        Map.of("roomId", roomId(MANAGER, "B-201"), "opening", 3931, "closing", 3990)))).status(200));
        assertEquals(4204L, num(row(saved, "A-101").get("opening")));
        assertEquals(85L, num(row(saved, "A-101").get("units")));

        Map<String, Object> dry = generate(MANAGER, "electricity", Map.of("period", "2026-12", "dryRun", true));
        assertEquals(true, dry.get("dryRun"));
        assertEquals(3, maps(dry.get("lines")).size());
        assertEquals(383L, num(line(dry, R1).get("amount")));
        assertEquals(383L, num(line(dry, R2).get("amount")));
        assertEquals(85L, num(line(dry, R1).get("units")));
        assertEquals("A-101", line(dry, R1).get("roomLabel"));
        assertEquals(531L, num(line(dry, R5).get("amount")));
        assertEquals(3L, num(dry.get("created")));
        assertEquals(383L + 383 + 531, num(dry.get("totalCharged")));
        // AC_ROOMS: nobody in the NON_AC A-102 is charged.
        assertTrue(maps(dry.get("lines")).stream().noneMatch(l -> "A-102".equals(l.get("roomLabel"))));
        // The dry run wrote nothing.
        assertTrue(dues("EB", "2026-12").isEmpty());
        assertEquals(1, audits("UTILITY_CHARGES_GENERATED")); // only the demo's

        Map<String, Object> real = generate(MANAGER, "electricity", Map.of("period", "2026-12"));
        assertEquals(3L, num(real.get("created")));
        assertEquals(Map.of(R1, 383, R2, 383, R5, 531), dues("EB", "2026-12"));
        assertEquals(2, audits("UTILITY_CHARGES_GENERATED"));

        Map<String, Object> again = generate(OWNER, "electricity", Map.of("period", "2026-12"));
        assertEquals(0L, num(again.get("created")));
        assertEquals(0L, num(again.get("totalCharged")));
        assertTrue(maps(again.get("lines")).stream().allMatch(l -> Boolean.TRUE.equals(l.get("alreadyBilled"))));
        assertEquals(3, dues("EB", "2026-12").size());
    }

    @Test
    void allRoomsReportsMissingReadingsAndCreatesOnlyMissingLinesLater() {
        setUtilities(OWNER, Map.of("electricity", electricity("METERED_PER_ROOM", 8.5, "ALL_ROOMS")));
        put(MANAGER, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12",
                "readings", List.of(Map.of("roomId", roomId(MANAGER, "A-101"), "closing", 4214)))).status(200);
        Map<String, Object> first = generate(MANAGER, "electricity", Map.of("period", "2026-12"));
        // 10 units x 8.5 = 85 / 2 = 42.5 -> 43. B-201 and A-102 have no reading yet; empty B-202 is not listed.
        assertEquals(List.of("A-102", "B-201"), strings(first.get("missingReadings")));
        assertEquals(2L, num(first.get("created")));
        assertEquals(43L, num(line(first, R1).get("amount")));

        // A-102 has no previous reading: the opening must be given.
        assertTrue(errors(put(MANAGER, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12",
                "readings", List.of(Map.of("roomId", roomId(MANAGER, "A-102"), "closing", 30))))).containsKey("readings[0].opening"));
        assertTrue(errors(put(MANAGER, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12",
                "readings", List.of(Map.of("roomId", roomId(MANAGER, "A-102"), "opening", 40, "closing", 30))))).containsKey("readings[0].closing"));
        put(MANAGER, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12", "readings", List.of(
                Map.of("roomId", roomId(MANAGER, "A-102"), "opening", 0, "closing", 30),
                Map.of("roomId", roomId(MANAGER, "B-201"), "closing", 3941)))).status(200);
        Map<String, Object> second = generate(MANAGER, "electricity", Map.of("period", "2026-12"));
        assertTrue(strings(second.get("missingReadings")).isEmpty());
        // 30 x 8.5 = 255 / 3 = 85 each; B-201 10 x 8.5 = 85. The A-101 lines already exist.
        assertEquals(4L, num(second.get("created")));
        assertEquals(85L * 4, num(second.get("totalCharged")));
        assertEquals(Map.of(R1, 43, R2, 43, R3, 85, "SRV-0007", 85, "SRV-0009", 85, R5, 85), dues("EB", "2026-12"));
    }

    @Test
    void splitEqualNeedsATotalBillAndRoundsUp() {
        setUtilities(MANAGER, Map.of("electricity", electricity("SPLIT_EQUAL", 0, "AC_ROOMS"), "internet", internet("SPLIT_EQUAL", 0)));
        assertTrue(errors(post(MANAGER, "/api/manage/utilities/internet/generate", Map.of("period", "2026-12"))).containsKey("totalBill"));
        assertTrue(errors(post(MANAGER, "/api/manage/utilities/internet/generate", Map.of("period", "2026-12", "totalBill", 0)))
                .containsKey("totalBill"));

        // Internet: all 6 residents, 1000 / 6 = 166.67 -> 167.
        Map<String, Object> net = generate(MANAGER, "internet", Map.of("period", "2026-12", "totalBill", 1000));
        assertEquals(6L, num(net.get("created")));
        assertEquals(167L * 6, num(net.get("totalCharged")));
        assertTrue(maps(net.get("lines")).stream().allMatch(l -> num(l.get("amount")) == 167 && l.get("units") == null));
        // Electricity, AC rooms only: 3 residents, 1000 / 3 -> 334.
        Map<String, Object> eb = generate(MANAGER, "electricity", Map.of("period", "2026-12", "totalBill", 1000));
        assertEquals(Map.of(R1, 334, R2, 334, R5, 334), dues("EB", "2026-12"));
        assertEquals(3L, num(eb.get("created")));
        assertEquals(6, dues("INTERNET", "2026-12").size());
    }

    @Test
    void includedPolicyIs409AndFixedPerResidentDryRunWritesNothing() {
        problem(post(MANAGER, "/api/manage/utilities/internet/generate", Map.of("period", "2026-12")), 409, "INVALID_STATE");
        problem(post(GRN_OWNER, "/api/manage/utilities/electricity/generate", Map.of("period", "2026-12")), 409, "INVALID_STATE");
        assertTrue(post(GRN_OWNER, "/api/manage/utilities/electricity/generate", Map.of("period", "2026-12"))
                .jsonField("detail").toString().contains("included in rent"));

        Map<String, Object> dry = generate(GRN_OWNER, "internet", Map.of("period", "2026-12", "dryRun", true));
        assertEquals(2, maps(dry.get("lines")).size());
        assertTrue(maps(dry.get("lines")).stream().allMatch(l -> num(l.get("amount")) == 300));
        assertEquals(600L, num(dry.get("totalCharged")));
        assertTrue(dues("INTERNET", "2026-12").isEmpty());
        assertTrue(list(get(GRN_OWNER, "/api/manage/rent/dues").status(200)).isEmpty());

        // Unknown utility path segment.
        problem(post(MANAGER, "/api/manage/utilities/water/generate", Map.of("period", "2026-12")), 404, "NOT_FOUND");
        assertTrue(errors(post(MANAGER, "/api/manage/utilities/electricity/generate", Map.of("period", "2026-13")))
                .containsKey("period"));
    }

    @Test
    void utilityDuesArePaidThroughTheRentFlowAndCountAsOutstanding() {
        long outstandingBefore = num(obj(get(OWNER, "/api/dashboard").status(200)).get("outstandingRent"));
        put(MANAGER, "/api/manage/utilities/meter-readings", Map.of("period", "2026-12",
                "readings", List.of(Map.of("roomId", roomId(MANAGER, "B-201"), "closing", 3990)))).status(200);
        generate(MANAGER, "electricity", Map.of("period", "2026-12"));
        assertEquals(outstandingBefore + 531, num(obj(get(OWNER, "/api/dashboard").status(200)).get("outstandingRent")));

        Map<String, Object> me = obj(get(R5, "/api/rent/me").status(200));
        assertEquals(8500L + 531, num(me.get("outstanding")));
        Map<String, Object> due = maps(me.get("dues")).stream().filter(d -> "EB".equals(d.get("kind")) && "2026-12".equals(d.get("period")))
                .findFirst().orElseThrow();
        assertEquals(531L, num(due.get("amount")));
        assertEquals("2027-01-05", due.get("dueDate"));

        Map<String, Object> pay = new HashMap<>();
        pay.put("dueId", num(due.get("id")));
        pay.put("amount", 531);
        pay.put("method", "UPI");
        pay.put("utr", "EBUTR123456");
        pay.put("paidOn", "2026-12-07");
        pay.put("proofFileId", LaneA.file(t, R5));
        long pid = num(obj(post(R5, "/api/rent/payments", pay).status(201)).get("id"));
        assertEquals("APPROVED", obj(post(MANAGER, "/api/manage/rent/payments/" + pid + "/approve", Map.of()).status(200)).get("status"));
        me = obj(get(R5, "/api/rent/me").status(200));
        assertEquals(8500L, num(me.get("outstanding")));
        assertEquals("PAID", maps(me.get("dues")).stream().filter(d -> num(d.get("id")) == num(due.get("id")))
                .findFirst().orElseThrow().get("status"));
        // Rent generation is unaffected by existing utility dues for the same period.
        assertEquals(0L, num(obj(post(MANAGER, "/api/manage/rent/generate", Map.of("period", "2026-12")).status(200)).get("created")));
        // And it shows up as EB income in the finance summary.
        Map<String, Object> s = obj(get(OWNER, "/api/manage/finance/summary?from=2026-12&to=2026-12").status(200));
        assertEquals(531L, num(LaneA.get(maps(s.get("months")).get(0), "income", "eb")));
    }

    @Test
    void settingsValidateAndKeepUtilitiesWhenOmitted() {
        Map<String, Object> bad = new HashMap<>(obj(get(OWNER, "/api/pg/settings").status(200)));
        bad.put("utilities", Map.of("electricity", electricity("METERED_PER_ROOM", 0, "ALL_ROOMS"),
                "internet", internet("FIXED_PER_RESIDENT", 0)));
        Map<String, Object> errs = errors(put(OWNER, "/api/pg/settings", bad));
        assertTrue(errs.containsKey("utilities.electricity.ratePerUnit"), errs.toString());
        assertTrue(errs.containsKey("utilities.internet.monthlyPerResident"), errs.toString());
        bad.put("utilities", Map.of("electricity", Map.of("mode", "FREE"), "internet", internet("INCLUDED", 0)));
        assertTrue(errors(put(OWNER, "/api/pg/settings", bad)).containsKey("utilities.electricity.mode"));
        bad.put("utilities", Map.of("electricity", electricity("METERED_PER_ROOM", 7.555, "AC_ROOMS")));
        assertTrue(errors(put(OWNER, "/api/pg/settings", bad)).containsKey("utilities.electricity.ratePerUnit"));

        // A settings form that does not know about utilities keeps them.
        Map<String, Object> plain = new HashMap<>(obj(get(OWNER, "/api/pg/settings").status(200)));
        plain.remove("utilities");
        plain.put("quietHours", "23:00-06:00");
        Map<String, Object> saved = obj(put(MANAGER, "/api/pg/settings", plain).status(200));
        assertEquals("METERED_PER_ROOM", LaneA.get(saved, "utilities", "electricity", "mode"));
        // Half a policy keeps the other half.
        saved = setUtilities(OWNER, Map.of("internet", internet("FIXED_PER_RESIDENT", 250)));
        assertEquals(250L, num(LaneA.get(saved, "utilities", "internet", "monthlyPerResident")));
        assertEquals("METERED_PER_ROOM", LaneA.get(saved, "utilities", "electricity", "mode"));
        assertTrue(audits("UTILITY_POLICY_UPDATED") >= 1);

        problem(put(KITCHEN, "/api/pg/settings", plain), 403, "FORBIDDEN");
        problem(put(R1, "/api/pg/settings", plain), 403, "FORBIDDEN");
        assertFalse(obj(get(R1, "/api/pg/settings").status(200)).isEmpty());
    }
}
