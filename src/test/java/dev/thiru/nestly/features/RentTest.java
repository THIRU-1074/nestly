package dev.thiru.nestly.features;

import static dev.thiru.nestly.features.LaneA.get;
import static dev.thiru.nestly.features.LaneA.list;
import static dev.thiru.nestly.features.LaneA.map;
import static dev.thiru.nestly.features.LaneA.num;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.TestApp;
import in.jolt.test.JoltTest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class RentTest {
    TestApp t;

    @BeforeEach
    void up() {
        t = TestApp.start();
    }

    @AfterEach
    void down() {
        t.close();
    }

    private long currentDue(String tok) {
        Map<String, Object> me = map(t.as(tok, t.http().get("/api/rent/me")).expect(200));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> dues = (List<Map<String, Object>>) me.get("dues");
        return dues.stream().filter(d -> "2026-12".equals(d.get("period"))).map(LaneA::id).findFirst().orElseThrow();
    }

    private JoltTest.Result pay(String tok, long dueId, int amount, String method, String utr, String paidOn, long file) {
        Map<String, Object> body = new HashMap<>();
        body.put("dueId", dueId);
        body.put("amount", amount);
        body.put("method", method);
        body.put("utr", utr);
        body.put("paidOn", paidOn);
        body.put("proofFileId", file);
        return t.as(tok, t.http().post("/api/rent/payments").json(body)).send();
    }

    @Test
    void generateIsIdempotent() {
        String manager = t.login("SRV-0002");
        assertEquals(6L, num(map(t.as(manager, t.http().post("/api/manage/rent/generate").json(Map.of("period", "2027-01"))).expect(200)).get("created")));
        assertEquals(0L, num(map(t.as(manager, t.http().post("/api/manage/rent/generate").json(Map.of("period", "2027-01"))).expect(200)).get("created")));
        // The demo already generated this month.
        assertEquals(0L, num(map(t.as(manager, t.http().post("/api/manage/rent/generate").json(Map.of("period", "2026-12"))).expect(200)).get("created")));

        List<Map<String, Object>> dues = list(t.as(manager, t.http().get("/api/manage/rent/dues?period=2027-01")).expect(200));
        assertEquals(6, dues.size());
        assertTrue(dues.stream().allMatch(d -> "DUE".equals(d.get("status")) && "2027-01-05".equals(d.get("dueDate"))));
        assertTrue(dues.stream().allMatch(d -> num(d.get("amount")) == 8500));
        assertEquals(1, list(t.as(manager, t.http().get("/api/manage/rent/dues?period=2026-12&status=PAID")).expect(200)).size());

        int audits = t.deps().db().queryOne("SELECT COUNT(*) FROM audit_log WHERE action = 'RENT_GENERATED'", rs -> rs.getInt(1)).orElseThrow();
        assertEquals(3, audits);
        t.as(manager, t.http().post("/api/manage/rent/generate").json(Map.of("period", "2027-13"))).expect(422);
        t.as(t.login("SRV-0004"), t.http().post("/api/manage/rent/generate").json(Map.of("period", "2027-02"))).expect(403);
    }

    @Test
    void paymentFlowWithApprovalAndRejection() {
        String r5 = t.login("SRV-0008");
        String r6 = t.login("SRV-0009");
        String manager = t.login("SRV-0002");

        Map<String, Object> me = map(t.as(r5, t.http().get("/api/rent/me")).expect(200));
        assertEquals("sunrisepg@okaxis", me.get("upiId"));
        assertEquals(8500L, num(me.get("outstanding")));
        long due = currentDue(r5);
        long file = LaneA.file(t, "SRV-0008");

        assertEquals(422, pay(r5, due, 5000, "UPI", "", "2026-12-06", file).status());
        assertEquals(422, pay(r5, due, 5000, "UPI", "12345", "2026-12-06", file).status());
        assertEquals(422, pay(r5, due, 5000, "UPI", "UTR-500001", "2026-12-06", file).status());
        assertEquals(422, pay(r5, due, 5000, "UPI", "UTR500001", "2026-12-08", file).status()); // future
        assertEquals(422, pay(r5, due, 5000, "UPI", "UTR500001", "2026-12-06", LaneA.file(t, "SRV-0009")).status());
        assertEquals(404, pay(r5, currentDue(r6), 5000, "UPI", "UTR500001", "2026-12-06", file).status());

        Map<String, Object> p = map(pay(r5, due, 5000, "UPI", "utr500001", "2026-12-06", file).status(201));
        assertEquals("PENDING", p.get("status"));
        assertEquals("UTR500001", p.get("utr"));
        assertEquals("2026-12", p.get("period"));
        assertEquals("SRV-0008", get(p, "member", "memberCode"));

        // Duplicate UTRs in the PG are refused (case-insensitive), including an approved demo one...
        long due6 = currentDue(r6);
        long file6 = LaneA.file(t, "SRV-0009");
        JoltTest.Result dup = pay(r6, due6, 100, "UPI", "UTR500001", "2026-12-06", file6);
        assertEquals(409, dup.status(), dup.text());
        assertEquals("DUPLICATE_UTR", dup.jsonField("code"));
        assertEquals("DUPLICATE_UTR", pay(r6, due6, 100, "BANK_TRANSFER", "412398765432", "2026-12-06", file6).jsonField("code"));
        // ...but a UTR whose claim was rejected may be used again.
        assertEquals(201, pay(r6, due6, 100, "BANK_TRANSFER", "HDFCN52026120700", "2026-12-06", file6).status());
        // Cash needs no UTR.
        assertEquals("", map(pay(r6, due6, 100, "CASH", null, "2026-12-06", file6).status(201)).get("utr"));

        List<Map<String, Object>> pending = list(t.as(manager, t.http().get("/api/manage/rent/payments?status=PENDING")).expect(200));
        assertEquals(4, pending.size()); // demo r2 + three new
        t.as(manager, t.http().get("/api/manage/rent/payments?status=MAYBE")).expect(422);

        long pid = LaneA.id(p);
        t.as(r5, t.http().post("/api/manage/rent/payments/" + pid + "/approve")).expect(403);
        Map<String, Object> approved = map(t.as(manager, t.http().post("/api/manage/rent/payments/" + pid + "/approve")).expect(200));
        assertEquals("APPROVED", approved.get("status"));
        assertEquals("SRV-0002", get(approved, "reviewedBy", "memberCode"));
        JoltTest.Result again = t.as(manager, t.http().post("/api/manage/rent/payments/" + pid + "/approve")).send();
        assertEquals(409, again.status());
        assertEquals("INVALID_STATE", again.jsonField("code"));

        me = map(t.as(r5, t.http().get("/api/rent/me")).expect(200));
        assertEquals(3500L, num(me.get("outstanding")));
        @SuppressWarnings("unchecked")
        Map<String, Object> d = ((List<Map<String, Object>>) me.get("dues")).get(0);
        assertEquals(5000L, num(d.get("paid")));
        assertEquals("PARTIAL", d.get("status"));
        // Lane C's demo also seeds an approved EB payment for last month, so count this due's payments only.
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> payments = (List<Map<String, Object>>) me.get("payments");
        assertEquals(1, payments.stream().filter(x -> num(x.get("dueId")) == due).count());

        // Reject needs a reason.
        long second = LaneA.id(map(pay(r5, due, 3500, "UPI", "UTR500002", "2026-12-07", file).status(201)));
        t.as(manager, t.http().post("/api/manage/rent/payments/" + second + "/reject").json(Map.of("reason", " "))).expect(422);
        Map<String, Object> rejected = map(t.as(manager, t.http().post("/api/manage/rent/payments/" + second + "/reject")
                .json(Map.of("reason", "Screenshot unreadable"))).expect(200));
        assertEquals("REJECTED", rejected.get("status"));
        assertEquals("Screenshot unreadable", rejected.get("rejectReason"));
        assertEquals(3500L, num(map(t.as(r5, t.http().get("/api/rent/me")).expect(200)).get("outstanding")));

        int audits = t.deps().db().queryOne("SELECT COUNT(*) FROM audit_log WHERE action IN ('RENT_APPROVED','RENT_REJECTED')",
                rs -> rs.getInt(1)).orElseThrow();
        assertEquals(2, audits);
    }

    @Test
    void extraCharge() {
        String manager = t.login("SRV-0002");
        long r5 = LaneA.memberId(t, "SRV-0008");
        Map<String, Object> due = map(t.as(manager, t.http().post("/api/manage/rent/dues")
                .json(Map.of("memberId", r5, "period", "2026-12", "amount", 450, "note", "Electricity (AC)"))).expect(201));
        assertEquals("DUE", due.get("status"));
        assertEquals(450L, num(due.get("amount")));
        assertEquals(8950L, num(map(t.as(t.login("SRV-0008"), t.http().get("/api/rent/me")).expect(200)).get("outstanding")));
    }
}
