package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.core.Codes;
import in.jolt.test.JoltTest;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.logging.Handler;
import java.util.logging.LogRecord;
import java.util.logging.Logger;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

/**
 * Regression tests for the security/correctness review: self-service guards (S1, S3, S4), role
 * gates (S5), invite lifecycle (C7), room rename conflicts (C8), device-request listing (C2, C3)
 * and request-log status codes.
 */
class ReviewFixesTest extends LaneBTest {
    static final String OWNER = "SRV-0001";
    static final String MANAGER = "SRV-0002";
    static final String KITCHEN = "SRV-0003";
    static final String ARJUN = "SRV-0004";
    static final String KARTHIK = "SRV-0005";
    static final String VICKY = "SRV-0006";
    static final String R5 = "SRV-0008";

    private long id(String code) {
        return LaneA.memberId(t, code);
    }

    /** Signs {@code code} in with the named device key; returns the response (200 or 403). */
    private JoltTest.Result loginWith(String code, String deviceName) {
        return t.http().post("/api/auth/login").header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("loginId", code, "password", "nestly-demo", "device", t.proof(deviceName)))
                .send();
    }

    // ------------------------------------------------------------------ S1 / S4 members

    @Test
    void adminsCannotResetTheirOwnDevice() {
        problem(post(MANAGER, "/api/manage/members/" + id(MANAGER) + "/reset-device", Map.of()), 403, "FORBIDDEN");
        problem(post(OWNER, "/api/manage/members/" + id(OWNER) + "/reset-device", Map.of()), 403, "FORBIDDEN");
        // The manager's device is untouched and still works.
        get(MANAGER, "/api/me").status(200);
        // Resetting someone else still works.
        post(MANAGER, "/api/manage/members/" + id(ARJUN) + "/reset-device", Map.of()).status(204);
        // The owner may reset the manager.
        post(OWNER, "/api/manage/members/" + id(MANAGER) + "/reset-device", Map.of()).status(204);
    }

    @Test
    void patchGuardsOwnRentAndValidatesLikeCreate() {
        long manager = id(MANAGER);
        int rent = obj(get(MANAGER, "/api/me/profile").status(200)).get("monthlyRent") instanceof Number n ? n.intValue() : 0;
        problem(patch(MANAGER, "/api/manage/members/" + manager, Map.of("monthlyRent", rent + 1)), 403, "FORBIDDEN");
        problem(patch(OWNER, "/api/manage/members/" + id(OWNER), Map.of("monthlyRent", 1)), 403, "FORBIDDEN");
        // Resending the unchanged value (a full edit form) is fine.
        patch(MANAGER, "/api/manage/members/" + manager, Map.of("monthlyRent", rent, "displayName", "Mgr")).status(200);
        // The owner may set the manager's rent.
        assertEquals(4321L, num(obj(patch(OWNER, "/api/manage/members/" + manager, Map.of("monthlyRent", 4321)).status(200))
                .get("monthlyRent")));

        String path = "/api/manage/members/" + id(ARJUN);
        assertTrue(errors(patch(MANAGER, path, Map.of("monthlyRent", -1))).containsKey("monthlyRent"));
        assertTrue(errors(patch(MANAGER, path, Map.of("monthlyRent", 1_000_001))).containsKey("monthlyRent"));
        // Plaintext PII is refused outright: format checks moved to the browser, which encrypts it.
        assertTrue(errors(patch(MANAGER, path, Map.of("email", "arjun@example.com"))).containsKey("email"));
        assertTrue(errors(patch(MANAGER, path, Map.of("idProofNumber", "1234"))).containsKey("idProofNumber"));
        // Encrypted PII keeps a size limit, and must be wrapped to the PG key / the member's current key.
        String pg = t.pgPublicKey(ARJUN);
        String arjunKey = t.memberPublicKey(ARJUN);
        var huge = t.sealPii(pg, arjunKey, Map.of("homeAddress", "x".repeat(5_000)));
        assertTrue(errors(patch(MANAGER, path, Map.of("pii", huge))).containsKey("pii.sealed"));
        var wrongPg = t.sealPii(arjunKey, null, Map.of("phone", "+91 90000 00000"));
        assertTrue(errors(patch(MANAGER, path, Map.of("pii", wrongPg))).containsKey("pii.pgWrap"));
        var wrongMember = t.sealPii(pg, t.memberPublicKey(KARTHIK), Map.of("phone", "+91 90000 00000"));
        assertTrue(errors(patch(MANAGER, path, Map.of("pii", wrongMember))).containsKey("pii.memberWrap"));
        Map<String, Object> ok = obj(patch(MANAGER, path, Map.of("monthlyRent", 9000,
                "pii", t.sealPii(pg, arjunKey, Map.of("email", "arjun.new@example.com")))).status(200));
        assertEquals(9000L, num(ok.get("monthlyRent")));
        assertFalse(t.deps().toJson(ok).contains("arjun.new"));
        // Arjun opens it with his own key; the manager with the PG key from their grant.
        assertEquals("arjun.new@example.com", t.openPii(map(ok.get("pii")), t.unlock(ARJUN)).get("email"));
        assertEquals("arjun.new@example.com", t.openPii(map(ok.get("pii")), t.pgPrivate(MANAGER, t.unlock(MANAGER))).get("email"));
    }

    // ------------------------------------------------------------------ C7 invites

    private JoltTest.Result join(String code, String device) {
        return t.http().post("/api/auth/join").header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("inviteCode", code, "password", "new-password-1", "device", t.proof(device),
                        "memberKey", t.newMemberKey(device, "new-password-1")))
                .send();
    }

    @Test
    void invitedMemberCanBeDeactivatedAndJoinNeedsInvitedStatus() {
        Map<String, Object> created = obj(post(MANAGER, "/api/manage/members",
                Map.of("fullName", "Ravi Kumar", "role", "RESIDENT", "monthlyRent", 8000,
                        "pii", t.sealPii(t.pgPublicKey(MANAGER), null, Map.of("phone", "9876543210")))).status(201));
        String code = (String) created.get("inviteCode");
        long rid = num(map(created.get("member")).get("id"));
        assertEquals("INVITED", map(created.get("member")).get("status"));

        Map<String, Object> off = obj(patch(MANAGER, "/api/manage/members/" + rid, Map.of("status", "INACTIVE")).status(200));
        assertEquals("INACTIVE", off.get("status"));
        assertTrue(t.deps().db().queryOne(
                        "SELECT invite_hash IS NULL AND invite_expires_at IS NULL FROM members WHERE id = ?",
                        rs -> rs.getBoolean(1), rid).orElseThrow(), "invite cleared");
        problem(join(code, "ravi-phone"), 400, "INVALID_INVITE");
        // Never joined: reactivating makes no sense; a new invite does.
        assertTrue(errors(patch(MANAGER, "/api/manage/members/" + rid, Map.of("status", "ACTIVE"))).containsKey("status"));
        String fresh = (String) obj(post(MANAGER, "/api/manage/members/" + rid + "/invite", Map.of()).status(200)).get("inviteCode");
        join(fresh, "ravi-phone").status(200);
        assertEquals("ACTIVE", t.deps().db().queryOne("SELECT status FROM members WHERE id = ?", rs -> rs.getString(1), rid).orElseThrow());

        // A deactivated member holding a still-stored invite hash cannot use it to come back.
        long vicky = id(VICKY);
        patch(MANAGER, "/api/manage/members/" + vicky, Map.of("status", "INACTIVE")).status(200);
        t.deps().db().update("UPDATE members SET invite_hash = ?, invite_expires_at = ? WHERE id = ?",
                Codes.sha256Hex("ABCDEFGH"), t.deps().now().plusSeconds(3600).toString(), vicky);
        problem(join("abcdefgh", "vicky-new"), 400, "INVALID_INVITE");
        assertEquals("INACTIVE", t.deps().db().queryOne("SELECT status FROM members WHERE id = ?", rs -> rs.getString(1), vicky).orElseThrow());
    }

    // ------------------------------------------------------------------ C8 rooms

    @Test
    void renamingARoomToAnExistingLabelIsAConflict() {
        List<Map<String, Object>> rooms = list(get(MANAGER, "/api/rooms").status(200));
        String taken = (String) rooms.get(0).get("label");
        long other = num(rooms.get(1).get("id"));
        problem(patch(MANAGER, "/api/manage/rooms/" + other, Map.of("label", taken)), 409, "CONFLICT");
        patch(MANAGER, "/api/manage/rooms/" + other, Map.of("label", "Z-999")).status(200);
    }

    // ------------------------------------------------------------------ C2 / C3 device requests

    @Test
    void deviceRequestListShowsAllStatusesNewestFirstWithHonestStatuses() {
        t.login(ARJUN); // device A becomes active
        assertEquals("DEVICE_PENDING", loginWith(ARJUN, "arjun-b").jsonField("code")); // B pending
        assertEquals("DEVICE_PENDING", loginWith(ARJUN, "arjun-c").jsonField("code")); // C supersedes B
        long c = list(get(MANAGER, "/api/manage/device-requests?status=PENDING").status(200)).stream()
                .filter(d -> ARJUN.equals(map(d.get("member")).get("memberCode")))
                .map(d -> num(d.get("id"))).findFirst().orElseThrow();
        post(MANAGER, "/api/manage/device-requests/" + c + "/approve", Map.of()).status(200); // A revoked

        t.login(KARTHIK);
        assertEquals("DEVICE_PENDING", loginWith(KARTHIK, "karthik-b").jsonField("code"));
        long kb = list(get(MANAGER, "/api/manage/device-requests?status=PENDING").status(200)).stream()
                .filter(d -> KARTHIK.equals(map(d.get("member")).get("memberCode")))
                .map(d -> num(d.get("id"))).findFirst().orElseThrow();
        post(MANAGER, "/api/manage/device-requests/" + kb + "/reject", Map.of()).status(200);

        t.login(VICKY);
        assertEquals("DEVICE_PENDING", loginWith(VICKY, "vicky-b").jsonField("code")); // stays pending

        List<Map<String, Object>> all = list(get(MANAGER, "/api/manage/device-requests").status(200));
        assertEquals(all, list(get(MANAGER, "/api/manage/device-requests?status=ALL").status(200)));
        List<Long> ids = all.stream().map(d -> num(d.get("id"))).toList();
        assertEquals(ids.stream().sorted(java.util.Comparator.reverseOrder()).toList(), ids, "newest first");
        assertEquals(Map.of("PENDING", 1L, "APPROVED", 4L, "REJECTED", 2L),
                all.stream().collect(Collectors.groupingBy(d -> (String) d.get("status"), Collectors.counting())),
                all.toString());

        Map<String, String> arjun = new HashMap<>();
        all.stream().filter(d -> ARJUN.equals(map(d.get("member")).get("memberCode")))
                .forEach(d -> arjun.put((String) d.get("label"), (String) d.get("status")));
        assertEquals(Map.of(
                "Test device SRV-0004", "APPROVED", // once active, later replaced
                "Test device arjun-b", "REJECTED",  // superseded, never approved
                "Test device arjun-c", "APPROVED"), arjun);

        List<Map<String, Object>> pending = list(get(MANAGER, "/api/manage/device-requests?status=PENDING").status(200));
        assertEquals(1, pending.size());
        assertEquals(VICKY, map(pending.get(0).get("member")).get("memberCode"));
        assertTrue(list(get(MANAGER, "/api/manage/device-requests?status=APPROVED").status(200)).stream()
                .allMatch(d -> "APPROVED".equals(d.get("status"))));
        List<Map<String, Object>> rejected = list(get(MANAGER, "/api/manage/device-requests?status=REJECTED").status(200));
        assertEquals(2, rejected.size());
        assertTrue(rejected.stream().allMatch(d -> "REJECTED".equals(d.get("status"))));
        get(MANAGER, "/api/manage/device-requests?status=MAYBE").status(422);

        // A reset wipes Vicky's pending request (never approved -> REJECTED) and her active device
        // (approved -> APPROVED).
        post(MANAGER, "/api/manage/members/" + id(VICKY) + "/reset-device", Map.of()).status(204);
        Map<String, String> vicky = new HashMap<>();
        list(get(MANAGER, "/api/manage/device-requests").status(200)).stream()
                .filter(d -> VICKY.equals(map(d.get("member")).get("memberCode")))
                .forEach(d -> vicky.put((String) d.get("label"), (String) d.get("status")));
        assertEquals(Map.of("Test device SRV-0006", "APPROVED", "Test device vicky-b", "REJECTED"), vicky);
        assertTrue(list(get(MANAGER, "/api/manage/device-requests?status=PENDING").status(200)).isEmpty());

        // The manager never sees the owner's or their own device rows; the owner sees the manager's.
        t.login(OWNER);
        assertFalse(list(get(MANAGER, "/api/manage/device-requests").status(200)).stream()
                .anyMatch(d -> List.of(OWNER, MANAGER).contains(map(d.get("member")).get("memberCode"))));
        assertTrue(list(get(OWNER, "/api/manage/device-requests").status(200)).stream()
                .anyMatch(d -> MANAGER.equals(map(d.get("member")).get("memberCode"))));
        // Dashboard still counts pending requests only.
        assertEquals(0L, num(obj(get(MANAGER, "/api/dashboard").status(200)).get("pendingDevices")));
    }

    // ------------------------------------------------------------------ S3 / S5 rent

    private JoltTest.Result pay(String who, long dueId, int amount, String utr) {
        Map<String, Object> body = new HashMap<>();
        body.put("dueId", dueId);
        body.put("amount", amount);
        body.put("method", "UPI");
        body.put("utr", utr);
        body.put("paidOn", "2026-12-06");
        body.put("proofFileId", LaneA.file(t, who));
        return post(who, "/api/rent/payments", body);
    }

    private long currentDue(String who) {
        return maps(obj(get(who, "/api/rent/me").status(200)).get("dues")).stream()
                .filter(d -> "2026-12".equals(d.get("period"))).map(d -> num(d.get("id"))).findFirst().orElseThrow();
    }

    @Test
    void reviewersCannotApproveTheirOwnPaymentsOrOverpayADue() {
        // The owner adds a charge for the manager; the manager pays it but cannot approve it.
        long due = num(obj(post(OWNER, "/api/manage/rent/dues",
                Map.of("memberId", id(MANAGER), "period", "2026-12", "amount", 500, "note", "Guest stay")).status(201)).get("id"));
        long own = num(obj(pay(MANAGER, due, 500, "MGRUTR0001").status(201)).get("id"));
        problem(post(MANAGER, "/api/manage/rent/payments/" + own + "/approve", Map.of()), 403, "FORBIDDEN");
        problem(post(MANAGER, "/api/manage/rent/payments/" + own + "/reject", Map.of("reason", "oops")), 403, "FORBIDDEN");
        assertEquals("APPROVED", obj(post(OWNER, "/api/manage/rent/payments/" + own + "/approve", Map.of()).status(200)).get("status"));

        // Submission is capped by balance minus other pending claims (due 8500).
        long rdue = currentDue(R5);
        long first = num(obj(pay(R5, rdue, 5000, "R5UTR00001").status(201)).get("id"));
        assertTrue(errors(pay(R5, rdue, 3501, "R5UTR00002")).containsKey("amount"));
        long second = num(obj(pay(R5, rdue, 3500, "R5UTR00003").status(201)).get("id"));
        assertTrue(errors(pay(R5, rdue, 1, "R5UTR00004")).containsKey("amount"));
        post(MANAGER, "/api/manage/rent/payments/" + first + "/approve", Map.of()).status(200);

        // A claim that slipped past the cap (legacy data) cannot be approved past the due amount.
        long sneaky = t.deps().db().insert(
                        "INSERT INTO rent_payments (pg_id, due_id, member_id, amount, method, utr, paid_on, proof_file_id, status, created_at)"
                                + " VALUES (?,?,?,?,'CASH','',?,?,'PENDING',?)",
                        LaneA.pgId(t, R5), rdue, id(R5), 4000, "2026-12-06", LaneA.file(t, R5), t.deps().nowText())
                .orElseThrow();
        problem(post(MANAGER, "/api/manage/rent/payments/" + sneaky + "/approve", Map.of()), 409, "INVALID_STATE");
        post(MANAGER, "/api/manage/rent/payments/" + second + "/approve", Map.of()).status(200);
        assertEquals("PAID", maps(obj(get(R5, "/api/rent/me").status(200)).get("dues")).stream()
                .filter(d -> num(d.get("id")) == rdue).findFirst().orElseThrow().get("status"));
        // Rejecting the excess claim is still possible.
        post(MANAGER, "/api/manage/rent/payments/" + sneaky + "/reject", Map.of("reason", "Duplicate")).status(200);
    }

    @Test
    void kitchenStaffHaveNoRentPages() {
        problem(get(KITCHEN, "/api/rent/me"), 403, "FORBIDDEN");
        problem(post(KITCHEN, "/api/rent/payments", Map.of("dueId", 1, "amount", 1, "method", "CASH",
                "paidOn", "2026-12-06", "proofFileId", 1)), 403, "FORBIDDEN");
        get(OWNER, "/api/rent/me").status(200);
        get(MANAGER, "/api/rent/me").status(200);
        get(ARJUN, "/api/rent/me").status(200);
    }

    // ------------------------------------------------------------------ meals (C1)

    @Test
    void mealWritesAreResidentsOnly() {
        problem(t.as(tok(KITCHEN), t.http().delete("/api/meals/me/leaves/1")).send(), 403, "FORBIDDEN");
        problem(t.as(tok(MANAGER), t.http().delete("/api/meals/me/leaves/1")).send(), 403, "FORBIDDEN");
    }

    // ------------------------------------------------------------------ request log

    @Test
    void requestLogRecordsTheRealErrorStatus() {
        Logger jul = Logger.getLogger("in.jolt.requests");
        List<String> lines = new java.util.concurrent.CopyOnWriteArrayList<>();
        Handler h = new Handler() {
            @Override
            public void publish(LogRecord r) {
                lines.add(r.getMessage());
            }

            @Override
            public void flush() {}

            @Override
            public void close() {}
        };
        jul.addHandler(h);
        try {
            get(ARJUN, "/api/complaints/999999").status(404);
            problem(get(ARJUN, "/api/manage/members"), 403, "FORBIDDEN");
            assertTrue(lines.stream().anyMatch(l -> l.startsWith("GET /api/complaints/999999 404 ")), lines.toString());
            assertTrue(lines.stream().anyMatch(l -> l.startsWith("GET /api/manage/members 403 ")), lines.toString());
            assertFalse(lines.stream().anyMatch(l -> l.contains(" 500 ")), lines.toString());
        } finally {
            jul.removeHandler(h);
        }
    }
}
