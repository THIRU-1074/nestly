package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Workspace / play hub resources and bookings. */
class HubsTest extends LaneBTest {
    static final String ARJUN = "SRV-0004";
    static final String KARTHIK = "SRV-0005";
    static final String VICKY = "SRV-0006";
    static final String MANAGER = "SRV-0002";

    private long resource(String hub, String name) {
        return list(get(MANAGER, "/api/hubs/" + hub + "/resources").status(200)).stream()
                .filter(r -> name.equals(r.get("name")))
                .map(r -> num(r.get("id")))
                .findFirst()
                .orElseThrow();
    }

    private Map<String, Object> slot(long resourceId, LocalDate date, String start, String end) {
        Map<String, Object> m = new HashMap<>();
        m.put("resourceId", resourceId);
        m.put("date", date.toString());
        m.put("start", start);
        m.put("end", end);
        return m;
    }

    @Test
    void overlapsAreSlotTaken() {
        LocalDate day = t.deps().today().plusDays(2);
        long desk1 = resource("workspace", "Desk 1");
        long desk2 = resource("workspace", "Desk 2");
        long carrom = resource("play", "Carrom board");

        Map<String, Object> b = obj(post(ARJUN, "/api/hubs/workspace/bookings", slot(desk2, day, "10:00", "11:00")).status(201));
        assertEquals("Desk 2", b.get("resourceName"));
        assertEquals("10:00", b.get("start"));
        assertEquals("11:00", b.get("end"));
        assertEquals(ARJUN, map(b.get("member")).get("memberCode"));

        // Same resource, overlapping slot.
        problem(post(KARTHIK, "/api/hubs/workspace/bookings", slot(desk2, day, "10:30", "11:30")), 409, "SLOT_TAKEN");
        problem(post(KARTHIK, "/api/hubs/workspace/bookings", slot(desk2, day, "09:00", "12:00")), 409, "SLOT_TAKEN");
        // Touching slots are fine.
        post(KARTHIK, "/api/hubs/workspace/bookings", slot(desk2, day, "11:00", "12:00")).status(201);
        // The same member cannot hold two overlapping bookings in one hub...
        problem(post(ARJUN, "/api/hubs/workspace/bookings", slot(desk1, day, "10:45", "11:15")), 409, "SLOT_TAKEN");
        // ...but may in the other hub.
        post(ARJUN, "/api/hubs/play/bookings", slot(carrom, day, "10:00", "11:00")).status(201);

        List<Map<String, Object>> list = list(get(VICKY, "/api/hubs/workspace/bookings?date=" + day).status(200));
        assertEquals(2, list.size());
        assertEquals("10:00", list.get(0).get("start"));
        assertEquals("11:00", list.get(1).get("start"));
    }

    @Test
    void gridDurationAndDateRules() {
        LocalDate today = t.deps().today(); // test clock: 10:00 IST
        LocalDate day = today.plusDays(3);
        long room = resource("workspace", "Meeting room");
        String path = "/api/hubs/workspace/bookings";

        assertTrue(errors(post(ARJUN, path, slot(room, day, "10:10", "11:00"))).containsKey("start"));
        assertTrue(errors(post(ARJUN, path, slot(room, day, "10:00", "11:05"))).containsKey("end"));
        assertTrue(errors(post(ARJUN, path, slot(room, day, "09:00", "13:15"))).containsKey("end"), "over 4h");
        assertTrue(errors(post(ARJUN, path, slot(room, day, "11:00", "10:00"))).containsKey("end"), "end before start");
        assertTrue(errors(post(ARJUN, path, slot(room, day, "04:45", "06:00"))).containsKey("start"), "before 05:00");
        assertTrue(errors(post(ARJUN, path, slot(room, day, "9:00", "10:00"))).containsKey("start"), "not HH:mm");
        assertTrue(errors(post(ARJUN, path, slot(room, today.plusDays(15), "10:00", "11:00"))).containsKey("date"));
        assertTrue(errors(post(ARJUN, path, slot(room, today.minusDays(1), "10:00", "11:00"))).containsKey("date"));
        assertTrue(errors(post(ARJUN, path, slot(room, today, "09:00", "09:30"))).containsKey("start"), "in the past");

        // Exactly 4 hours, and today from the current slot on, are fine.
        post(ARJUN, path, slot(room, day, "12:00", "16:00")).status(201);
        post(KARTHIK, path, slot(room, today, "10:00", "10:30")).status(201);
        post(KARTHIK, path, slot(room, day, "19:45", "23:45")).status(201);
    }

    @Test
    void hubSegmentAndResourceScope() {
        get(ARJUN, "/api/hubs/kitchen/resources").status(404);
        get(ARJUN, "/api/hubs/WORKSPACE/resources").status(404);
        long carrom = resource("play", "Carrom board");
        // A play resource is not found through the workspace hub.
        post(ARJUN, "/api/hubs/workspace/bookings", slot(carrom, t.deps().today().plusDays(1), "10:00", "11:00"))
                .status(404);
        // Default date is today: the demo has today's bookings.
        List<Map<String, Object>> today = list(get(ARJUN, "/api/hubs/workspace/bookings").status(200));
        assertFalse(today.isEmpty());
        assertTrue(today.stream().allMatch(b -> t.deps().today().toString().equals(b.get("date"))));
    }

    @Test
    void cancelOwnOrAsAdmin() {
        LocalDate day = t.deps().today().plusDays(4);
        long desk1 = resource("workspace", "Desk 1");
        long arjun = num(obj(post(ARJUN, "/api/hubs/workspace/bookings", slot(desk1, day, "08:00", "09:00")).status(201)).get("id"));
        long karthik = num(obj(post(KARTHIK, "/api/hubs/workspace/bookings", slot(desk1, day, "09:00", "10:00")).status(201)).get("id"));

        problem(delete(KARTHIK, "/api/hubs/workspace/bookings/" + arjun), 403, "FORBIDDEN");
        delete(ARJUN, "/api/hubs/play/bookings/" + arjun).status(404); // wrong hub
        delete(ARJUN, "/api/hubs/workspace/bookings/" + arjun).status(204);
        delete(MANAGER, "/api/hubs/workspace/bookings/" + karthik).status(204);
        delete(MANAGER, "/api/hubs/workspace/bookings/" + karthik).status(404);
        assertTrue(list(get(ARJUN, "/api/hubs/workspace/bookings?date=" + day).status(200)).isEmpty());
        assertTrue(get(MANAGER, "/api/manage/audit").status(200).text().contains("HUB_BOOKING_CANCELLED"));
    }

    @Test
    void adminsManageResources() {
        Map<String, Object> ps5 = Map.of("name", "PS5", "kind", "CONSOLE", "capacity", 2, "description", "Two controllers");
        problem(post(ARJUN, "/api/manage/hubs/play/resources", ps5), 403, "FORBIDDEN");
        Map<String, Object> created = obj(post(MANAGER, "/api/manage/hubs/play/resources", ps5).status(201));
        assertEquals("PLAY", created.get("hub"));
        assertEquals(true, created.get("active"));
        long id = num(created.get("id"));

        assertTrue(errors(post(MANAGER, "/api/manage/hubs/play/resources", Map.of("name", "x".repeat(41), "capacity", 2)))
                .containsKey("name"));
        assertTrue(errors(post(MANAGER, "/api/manage/hubs/play/resources", Map.of("name", "Big", "capacity", 51)))
                .containsKey("capacity"));
        assertTrue(errors(post(MANAGER, "/api/manage/hubs/play/resources", Map.of("name", " ", "capacity", 2)))
                .containsKey("name"));
        patch(MANAGER, "/api/manage/hubs/workspace/resources/" + id, Map.of("active", false)).status(404); // other hub

        Map<String, Object> off = obj(patch(MANAGER, "/api/manage/hubs/play/resources/" + id, Map.of("active", false)).status(200));
        assertEquals(false, off.get("active"));
        assertEquals("PS5", off.get("name"));
        assertFalse(get(ARJUN, "/api/hubs/play/resources").status(200).text().contains("PS5"), "residents see active only");
        assertTrue(get(MANAGER, "/api/hubs/play/resources").status(200).text().contains("PS5"));
        assertTrue(errors(post(ARJUN, "/api/hubs/play/bookings", slot(id, t.deps().today().plusDays(1), "18:00", "19:00")))
                .containsKey("resourceId"));
    }
}
