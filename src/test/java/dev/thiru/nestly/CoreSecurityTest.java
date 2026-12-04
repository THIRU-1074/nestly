package dev.thiru.nestly;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import in.jolt.test.JoltTest;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Device binding, PII hiding and tenant isolation of the core routes. */
class CoreSecurityTest {
    TestApp t;

    @BeforeEach
    void up() {
        t = TestApp.start();
    }

    @AfterEach
    void down() {
        t.close();
    }

    @Test
    void secondDeviceNeedsApproval() {
        t.login("SRV-0004");
        JoltTest.Result r = t.http().post("/api/auth/login").header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("loginId", "SRV-0004", "password", "nestly-demo", "device", t.proof("other-phone")))
                .send();
        assertEquals(403, r.status());
        assertEquals("DEVICE_PENDING", r.jsonField("code"));
    }

    @Test
    void residentsNeverSeePii() {
        String tok = t.login("SRV-0005");
        String body = t.as(tok, t.http().get("/api/members")).expect(200).text();
        assertFalse(body.contains("9840"), body);
        assertFalse(body.contains("@example.com"), body);
        t.as(tok, t.http().get("/api/manage/members")).expect(403);
    }

    @Test
    @SuppressWarnings("unchecked")
    void otherPgIdsAre404() {
        String srv = t.login("SRV-0002");
        String grn = t.login("GRN-0001");
        List<Map<String, Object>> rooms = t.as(srv, t.http().get("/api/rooms")).expect(200).json(List.class);
        Object roomId = rooms.get(0).get("id");
        t.as(grn, t.http().patch("/api/manage/rooms/" + roomId).json(Map.of("capacity", 4))).expect(404);
        String grnMembers = t.as(grn, t.http().get("/api/manage/members")).expect(200).text();
        assertTrue(grnMembers.contains("GRN-0001"));
        assertFalse(grnMembers.contains("SRV-"));
    }
}
