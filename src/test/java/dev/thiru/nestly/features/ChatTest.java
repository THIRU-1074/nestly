package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import in.jolt.test.JoltTest;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;

/** Chat channels, permissions, DMs and the ticket-authenticated SSE stream. */
class ChatTest extends LaneBTest {
    static final String OWNER = "SRV-0001";
    static final String MANAGER = "SRV-0002";
    static final String KITCHEN = "SRV-0003";
    static final String ARJUN = "SRV-0004";
    static final String KARTHIK = "SRV-0005";
    static final String VICKY = "SRV-0006";
    static final String NAVEEN = "SRV-0007";

    private Map<String, Object> channel(String who, String kind) {
        return list(get(who, "/api/chat/channels").status(200)).stream()
                .filter(c -> kind.equals(c.get("kind")))
                .findFirst()
                .orElseThrow(() -> new AssertionError("no " + kind + " channel for " + who));
    }

    private long channelId(String who, String kind) {
        return num(channel(who, kind).get("id"));
    }

    @Test
    void channelListOrderNamesAndUnread() {
        List<Map<String, Object>> arjun = list(get(ARJUN, "/api/chat/channels").status(200));
        assertEquals("GENERAL", arjun.get(0).get("kind"));
        assertEquals("general", arjun.get(0).get("name"));
        assertEquals("ANNOUNCEMENTS", arjun.get(1).get("kind"));
        assertEquals("announcements", arjun.get(1).get("name"));
        Map<String, Object> dm = arjun.get(2);
        assertEquals("DM", dm.get("kind"));
        assertEquals("Karthik", dm.get("name"));
        assertEquals(KARTHIK, map(dm.get("other")).get("memberCode"));
        assertNull(arjun.get(0).get("other"));
        assertNotNull(arjun.get(0).get("lastMessage"));
        // 8 demo messages in #general, 2 of them Arjun's own.
        assertEquals(6L, num(arjun.get(0).get("unread")));
        assertEquals(2L, num(arjun.get(1).get("unread")));
        assertEquals(0L, num(dm.get("unread")), "Arjun read the DM; his own messages never count");

        Map<String, Object> karthikDm = channel(KARTHIK, "DM");
        assertEquals(2L, num(karthikDm.get("unread")));
        post(KARTHIK, "/api/chat/channels/" + num(karthikDm.get("id")) + "/read", Map.of()).status(204);
        assertEquals(0L, num(channel(KARTHIK, "DM").get("unread")));

        // Read markers are created lazily for the shared channels too.
        long general = channelId(VICKY, "GENERAL");
        post(VICKY, "/api/chat/channels/" + general + "/read", Map.of()).status(204);
        assertEquals(0L, num(channel(VICKY, "GENERAL").get("unread")));
        post(ARJUN, "/api/chat/channels/" + general + "/messages", Map.of("body", "hello")).status(201);
        assertEquals(1L, num(channel(VICKY, "GENERAL").get("unread")));
    }

    @Test
    void onlyOwnersAndManagersPostAnnouncements() {
        long ann = channelId(ARJUN, "ANNOUNCEMENTS");
        String path = "/api/chat/channels/" + ann + "/messages";
        problem(post(ARJUN, path, Map.of("body", "Free pizza!")), 403, "FORBIDDEN");
        problem(post(KITCHEN, path, Map.of("body", "Menu changed")), 403, "FORBIDDEN");
        Map<String, Object> m = obj(post(MANAGER, path, Map.of("body", "  Lift maintenance at 3 PM  ")).status(201));
        assertEquals("Lift maintenance at 3 PM", m.get("body"));
        assertEquals(MANAGER, map(m.get("author")).get("memberCode"));
        assertEquals(ann, num(m.get("channelId")));
        post(OWNER, path, Map.of("body", "Rent reminder")).status(201);
        // Everyone can read announcements.
        assertTrue(get(ARJUN, path).status(200).text().contains("Lift maintenance"));
    }

    @Test
    void bodyLimitsAndPaging() {
        long general = channelId(ARJUN, "GENERAL");
        String path = "/api/chat/channels/" + general + "/messages";
        assertTrue(errors(post(ARJUN, path, Map.of("body", "   "))).containsKey("body"));
        assertTrue(errors(post(ARJUN, path, Map.of("body", "x".repeat(2001)))).containsKey("body"));
        post(ARJUN, path, Map.of("body", "y".repeat(2000))).status(201);
        long a = num(obj(post(ARJUN, path, Map.of("body", "one")).status(201)).get("id"));
        long b = num(obj(post(KARTHIK, path, Map.of("body", "two")).status(201)).get("id"));
        long c = num(obj(post(ARJUN, path, Map.of("body", "three")).status(201)).get("id"));

        List<Map<String, Object>> latest = list(get(VICKY, path + "?limit=2").status(200));
        assertEquals(List.of(b, c), latest.stream().map(m -> num(m.get("id"))).toList(), "oldest first");
        List<Map<String, Object>> older = list(get(VICKY, path + "?before=" + b + "&limit=1").status(200));
        assertEquals(List.of(a), older.stream().map(m -> num(m.get("id"))).toList());
        assertEquals(12, list(get(VICKY, path).status(200)).size(), "8 demo + 4 new, default limit 50");
        assertEquals(12, list(get(VICKY, path + "?limit=500").status(200)).size());
        get(VICKY, path + "?before=abc").status(422);
    }

    @Test
    void dmsAreInvisibleToOtherMembers() {
        long dm = channelId(ARJUN, "DM");
        String path = "/api/chat/channels/" + dm + "/messages";
        get(KARTHIK, path).status(200);
        problem(get(VICKY, path), 404, "NOT_FOUND");
        problem(post(VICKY, path, Map.of("body", "hi")), 404, "NOT_FOUND");
        problem(post(VICKY, "/api/chat/channels/" + dm + "/read", Map.of()), 404, "NOT_FOUND");
        problem(get(MANAGER, path), 404, "NOT_FOUND"); // admins cannot read DMs either
        assertFalse(list(get(VICKY, "/api/chat/channels").status(200)).stream().anyMatch(c -> num(c.get("id")) == dm));
    }

    @Test
    void getOrCreateDm() {
        long naveen = memberId(VICKY, NAVEEN);
        Map<String, Object> created = obj(post(VICKY, "/api/chat/dm", Map.of("memberId", naveen)).status(200));
        assertEquals("DM", created.get("kind"));
        assertEquals("Naveen", created.get("name"));
        assertEquals(0L, num(created.get("unread")));
        assertNull(created.get("lastMessage"));
        long id = num(created.get("id"));
        long vicky = memberId(NAVEEN, VICKY);
        Map<String, Object> again = obj(post(NAVEEN, "/api/chat/dm", Map.of("memberId", vicky)).status(200));
        assertEquals(id, num(again.get("id")));
        assertEquals("Vicky", again.get("name"));

        assertTrue(errors(post(VICKY, "/api/chat/dm", Map.of("memberId", vicky))).containsKey("memberId"));
        assertTrue(errors(post(VICKY, "/api/chat/dm", Map.of())).containsKey("memberId"));
        post(VICKY, "/api/chat/dm", Map.of("memberId", 999_999)).status(404);
        long grnMember = memberId("GRN-0002", "GRN-0003");
        post(VICKY, "/api/chat/dm", Map.of("memberId", grnMember)).status(404);

        // The new DM is listed first among DMs once it has the latest activity.
        post(NAVEEN, "/api/chat/channels/" + id + "/messages", Map.of("body", "Hey Vicky")).status(201);
        Map<String, Object> listed = channel(VICKY, "DM");
        assertEquals(id, num(listed.get("id")));
        assertEquals(1L, num(listed.get("unread")));
    }

    /** Opens the stream with {@code ticket} while {@code poster} keeps posting until it returns. */
    private JoltTest.Result streamWhile(String ticket, Runnable poster) throws InterruptedException {
        AtomicBoolean done = new AtomicBoolean();
        Thread bg = new Thread(() -> {
            for (int i = 0; i < 100 && !done.get(); i++) {
                poster.run();
                try {
                    Thread.sleep(100);
                } catch (InterruptedException e) {
                    return;
                }
            }
        });
        bg.start();
        try {
            return t.http().get("/api/chat/stream?ticket=" + ticket).maxEvents(1).timeout(Duration.ofSeconds(15)).send();
        } finally {
            done.set(true);
            bg.join(5_000);
        }
    }

    private String ticket(String who) {
        String ticket = (String) obj(post(who, "/api/chat/stream-ticket", Map.of()).status(200)).get("ticket");
        assertNotNull(ticket);
        return ticket;
    }

    @Test
    void streamDeliversNamedMessageEventsAndTicketIsSingleUse() throws Exception {
        long general = channelId(ARJUN, "GENERAL");
        String ticket = ticket(KARTHIK);
        JoltTest.Result stream = streamWhile(ticket,
                () -> post(ARJUN, "/api/chat/channels/" + general + "/messages", Map.of("body", "live hello")));
        assertEquals(200, stream.status());
        assertTrue(stream.header("Content-Type").startsWith("text/event-stream"));
        assertEquals("no-cache", stream.header("Cache-Control"));
        assertEquals("no", stream.header("X-Accel-Buffering"));
        List<JoltTest.Event> events = stream.events();
        assertFalse(events.isEmpty(), stream.text());
        assertEquals("message", events.get(0).name());
        assertTrue(events.get(0).data().contains("\"body\":\"live hello\""), events.get(0).data());
        assertTrue(events.get(0).data().contains("\"channelId\":" + general));
        assertFalse(events.get(0).data().contains("9840"));

        // Second use of the same ticket, a made-up one, none, or an expired one: 401.
        t.http().get("/api/chat/stream?ticket=" + ticket).expect(401);
        t.http().get("/api/chat/stream?ticket=deadbeef").expect(401);
        t.http().get("/api/chat/stream").expect(401);
        String stale = ticket(KARTHIK);
        t.clock().advance(Duration.ofSeconds(61));
        t.http().get("/api/chat/stream?ticket=" + stale).expect(401);
        // The ticket endpoint itself needs a signed-in member.
        t.http().post("/api/chat/stream-ticket").json(Map.of()).expect(401);
    }

    /** Opens {@code who}'s stream; {@code action} runs on another thread after one second. */
    private long[] streamThen(String ticket, Runnable action, JoltTest.Result[] out) throws InterruptedException {
        Thread bg = new Thread(() -> {
            try {
                Thread.sleep(1_000);
            } catch (InterruptedException e) {
                return;
            }
            action.run();
        });
        bg.start();
        long start = System.nanoTime();
        out[0] = t.http().get("/api/chat/stream?ticket=" + ticket).timeout(Duration.ofSeconds(20)).send();
        long ms = (System.nanoTime() - start) / 1_000_000;
        bg.join(5_000);
        return new long[] {ms};
    }

    @Test
    void deviceResetClosesTheOpenStream() throws Exception {
        String manager = tok(MANAGER);
        long karthik = memberId(MANAGER, KARTHIK);
        String ticket = ticket(KARTHIK);
        JoltTest.Result[] res = new JoltTest.Result[1];
        long ms = streamThen(ticket, () -> t.as(manager,
                t.http().post("/api/manage/members/" + karthik + "/reset-device").json(Map.of())).expect(204), res)[0];
        assertEquals(200, res[0].status());
        assertTrue(res[0].text().contains("connected"), res[0].text());
        assertTrue(ms < 10_000, "stream should end right after the reset, took " + ms + " ms");
        // The old session is gone too, so no new ticket can be had with it.
        post(KARTHIK, "/api/chat/stream-ticket", Map.of()).status(401);
    }

    @Test
    void deactivationClosesTheOpenStream() throws Exception {
        String manager = tok(MANAGER);
        long vicky = memberId(MANAGER, VICKY);
        String ticket = ticket(VICKY);
        JoltTest.Result[] res = new JoltTest.Result[1];
        long ms = streamThen(ticket, () -> t.as(manager,
                t.http().patch("/api/manage/members/" + vicky).json(Map.of("status", "INACTIVE"))).expect(200), res)[0];
        assertEquals(200, res[0].status());
        assertTrue(ms < 10_000, "stream should end right after deactivation, took " + ms + " ms");
    }

    @Test
    void ticketIsBoundToTheDeviceThatAskedForIt() {
        String ticket = ticket(NAVEEN);
        long naveen = memberId(MANAGER, NAVEEN);
        post(MANAGER, "/api/manage/members/" + naveen + "/reset-device", Map.of()).status(204);
        // Naveen signs in again from a new device (bound at once after a reset): the old ticket is dead.
        t.login(NAVEEN);
        t.http().get("/api/chat/stream?ticket=" + ticket).timeout(Duration.ofSeconds(5)).expect(401);
    }

    @Test
    void streamDoesNotLeakOtherPeoplesDms() throws Exception {
        long dm = channelId(ARJUN, "DM");
        long general = channelId(ARJUN, "GENERAL");
        String ticket = ticket(VICKY);
        JoltTest.Result stream = streamWhile(ticket, () -> {
            post(ARJUN, "/api/chat/channels/" + dm + "/messages", Map.of("body", "secret dm"));
            post(ARJUN, "/api/chat/channels/" + general + "/messages", Map.of("body", "public note"));
        });
        List<JoltTest.Event> events = stream.events();
        assertFalse(events.isEmpty(), stream.text());
        assertTrue(events.get(0).data().contains("public note"));
        assertFalse(stream.text().contains("secret dm"));
    }
}
