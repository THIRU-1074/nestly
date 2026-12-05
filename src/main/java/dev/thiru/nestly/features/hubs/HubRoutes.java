package dev.thiru.nestly.features.hubs;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Request;
import in.jolt.Router;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Workspace and play-area hubs: bookable resources (desks, meeting room, carrom, ...) and
 * 15-minute-grid bookings. The {@code :hub} path segment is "workspace" or "play"; anything else
 * is 404. Every query is scoped to the caller's PG; a resource of another PG or of the other hub
 * is "not found".
 */
public final class HubRoutes {
    private static final Pattern HH_MM = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d");
    private static final LocalTime OPENS = LocalTime.of(5, 0);
    private static final LocalTime CLOSES = LocalTime.of(23, 59);
    private static final Duration MAX_BOOKING = Duration.ofHours(4);
    private static final int MAX_DAYS_AHEAD = 14;

    /** Mirrors HubResource in types.ts. */
    public record HubResource(
            long id, String hub, String name, String kind, int capacity, String description, boolean active) {}

    /** Mirrors HubBooking in types.ts. */
    public record HubBooking(
            long id, long resourceId, String resourceName, MemberPublic member, String date, String start, String end,
            String note) {}

    public record ResourceReq(String name, String kind, Integer capacity, String description, Boolean active) {}

    public record BookingReq(Long resourceId, String date, String start, String end, String note) {}

    private static final String RESOURCE_SELECT =
            "SELECT id, hub, name, kind, capacity, description, active FROM hub_resources";

    private static final String BOOKING_SELECT =
            "SELECT b.id, b.resource_id, r.name AS resource_name, b.member_id, b.date, b.start_time, b.end_time, b.note"
                    + " FROM hub_bookings b JOIN hub_resources r ON r.id = b.resource_id";

    private final Deps deps;

    public HubRoutes(Deps deps) {
        this.deps = deps;
    }

    /** "workspace" -> WORKSPACE, "play" -> PLAY, anything else 404. */
    static String hub(Request req) {
        String v = req.param("hub");
        if ("workspace".equals(v)) {
            return "WORKSPACE";
        }
        if ("play".equals(v)) {
            return "PLAY";
        }
        throw ApiError.notFound("Hub");
    }

    private static HubResource mapResource(ResultSet rs) throws SQLException {
        return new HubResource(
                rs.getLong("id"), rs.getString("hub"), rs.getString("name"), rs.getString("kind"),
                rs.getInt("capacity"), rs.getString("description"), rs.getInt("active") == 1);
    }

    private HubResource resource(Sql sql, long pgId, String hub, long id) {
        return sql.queryOne(RESOURCE_SELECT + " WHERE pg_id = ? AND hub = ? AND id = ?", HubRoutes::mapResource, pgId, hub, id)
                .orElseThrow(() -> ApiError.notFound("Resource"));
    }

    private HubBooking booking(Sql sql, long pgId, String hub, long id) {
        record Row(long id, long resourceId, String resourceName, long memberId, String date, String start, String end, String note) {}
        Row r = sql.queryOne(
                        BOOKING_SELECT + " WHERE b.pg_id = ? AND r.pg_id = ? AND r.hub = ? AND b.id = ?",
                        rs -> new Row(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getLong(4), rs.getString(5),
                                rs.getString(6), rs.getString(7), rs.getString(8)),
                        pgId, pgId, hub, id)
                .orElseThrow(() -> ApiError.notFound("Booking"));
        MemberPublic member = deps.members().orNull(sql, pgId, r.memberId());
        return new HubBooking(r.id(), r.resourceId(), r.resourceName(), member, r.date(), r.start(), r.end(), r.note());
    }

    private static void validateResource(ResourceReq in, boolean partial) {
        Http.Validation v = Http.Validation.start();
        String name = in.name() == null ? null : in.name().strip();
        if (!partial || in.name() != null) {
            v.notBlank("name", name).maxLen("name", name, 40);
        }
        if (!partial || in.capacity() != null) {
            int cap = in.capacity() == null ? 1 : in.capacity();
            v.range("capacity", cap, 1, 50);
        }
        v.maxLen("kind", Http.trim(in.kind()), 30);
        v.maxLen("description", Http.trim(in.description()), 300);
        v.validate();
    }

    public void register(Router r) {
        r.get("/hubs/:hub/resources", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            String hub = hub(req);
            // Admins manage inactive resources too; everyone else only sees what can be booked.
            String filter = ctx.isPgAdmin() ? "" : " AND active = 1";
            res.json(deps.db().query(
                    RESOURCE_SELECT + " WHERE pg_id = ? AND hub = ?" + filter + " ORDER BY id",
                    HubRoutes::mapResource, ctx.pgId(), hub));
        });

        r.post("/manage/hubs/:hub/resources", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String hub = hub(req);
            ResourceReq in = Http.body(req, ResourceReq.class);
            validateResource(in, false);
            HubResource out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                long id = sql.insert(
                                "INSERT INTO hub_resources (pg_id, hub, name, kind, capacity, description, active) VALUES (?,?,?,?,?,?,?)",
                                ctx.pgId(), hub, in.name().strip(), Http.trim(in.kind()),
                                in.capacity() == null ? 1 : in.capacity(), Http.trim(in.description()),
                                in.active() == null || in.active() ? 1 : 0)
                        .orElseThrow();
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "HUB_RESOURCE_CREATED", hub + " " + in.name().strip());
                return resource(sql, ctx.pgId(), hub, id);
            });
            res.status(201).json(out);
        });

        r.patch("/manage/hubs/:hub/resources/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String hub = hub(req);
            long id = Http.id(req, "id");
            ResourceReq in = Http.body(req, ResourceReq.class);
            validateResource(in, true);
            HubResource out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                HubResource cur = resource(sql, ctx.pgId(), hub, id);
                sql.update(
                        "UPDATE hub_resources SET name = COALESCE(?, name), kind = COALESCE(?, kind), capacity = COALESCE(?, capacity),"
                                + " description = COALESCE(?, description), active = COALESCE(?, active)"
                                + " WHERE id = ? AND pg_id = ? AND hub = ?",
                        in.name() == null ? null : in.name().strip(),
                        in.kind() == null ? null : in.kind().strip(),
                        in.capacity(),
                        in.description() == null ? null : in.description().strip(),
                        in.active() == null ? null : (in.active() ? 1 : 0),
                        id, ctx.pgId(), hub);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "HUB_RESOURCE_UPDATED", hub + " " + cur.name());
                return resource(sql, ctx.pgId(), hub, id);
            });
            res.json(out);
        });

        r.get("/hubs/:hub/bookings", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            String hub = hub(req);
            LocalDate date = Http.queryDate(req, "date", deps.today());
            Map<Long, MemberPublic> members = deps.members().all(deps.db(), ctx.pgId());
            List<HubBooking> out = deps.db().query(
                    BOOKING_SELECT + " WHERE b.pg_id = ? AND r.pg_id = ? AND r.hub = ? AND b.date = ?"
                            + " ORDER BY r.id, b.start_time",
                    rs -> new HubBooking(
                            rs.getLong(1), rs.getLong(2), rs.getString(3), members.get(rs.getLong(4)), rs.getString(5),
                            rs.getString(6), rs.getString(7), rs.getString(8)),
                    ctx.pgId(), ctx.pgId(), hub, date.toString());
            res.json(out);
        });

        r.post("/hubs/:hub/bookings", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            String hub = hub(req);
            BookingReq in = Http.body(req, BookingReq.class);
            Slot slot = validateBooking(in);
            HubBooking out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                // Check and insert in one IMMEDIATE transaction: writers are serialised, so two
                // requests for the same slot cannot both pass the overlap check.
                HubResource resource = resource(sql, ctx.pgId(), hub, in.resourceId());
                if (!resource.active()) {
                    throw new ApiError(422, null, "Validation failed", Map.of("resourceId", "is not available for booking"));
                }
                int clash = sql.queryOne(
                                "SELECT COUNT(*) FROM hub_bookings WHERE pg_id = ? AND resource_id = ? AND date = ?"
                                        + " AND start_time < ? AND end_time > ?",
                                rs -> rs.getInt(1), ctx.pgId(), resource.id(), slot.date(), slot.end(), slot.start())
                        .orElse(0);
                if (clash > 0) {
                    throw ApiError.conflict("SLOT_TAKEN", resource.name() + " is already booked in that slot");
                }
                int mine = sql.queryOne(
                                "SELECT COUNT(*) FROM hub_bookings b JOIN hub_resources r ON r.id = b.resource_id"
                                        + " WHERE b.pg_id = ? AND r.hub = ? AND b.member_id = ? AND b.date = ?"
                                        + " AND b.start_time < ? AND b.end_time > ?",
                                rs -> rs.getInt(1), ctx.pgId(), hub, ctx.memberId(), slot.date(), slot.end(), slot.start())
                        .orElse(0);
                if (mine > 0) {
                    throw ApiError.conflict("SLOT_TAKEN", "You already have a booking in this hub at that time");
                }
                long id = sql.insert(
                                "INSERT INTO hub_bookings (pg_id, resource_id, member_id, date, start_time, end_time, note, created_at)"
                                        + " VALUES (?,?,?,?,?,?,?,?)",
                                ctx.pgId(), resource.id(), ctx.memberId(), slot.date(), slot.start(), slot.end(),
                                Http.trim(in.note()), deps.nowText())
                        .orElseThrow();
                return booking(sql, ctx.pgId(), hub, id);
            });
            res.status(201).json(out);
        });

        r.delete("/hubs/:hub/bookings/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            String hub = hub(req);
            long id = Http.id(req, "id");
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                HubBooking b = booking(sql, ctx.pgId(), hub, id);
                boolean own = b.member() != null && b.member().id() == ctx.memberId();
                if (!own && !ctx.isPgAdmin()) {
                    throw ApiError.forbidden("You can only cancel your own bookings");
                }
                sql.update("DELETE FROM hub_bookings WHERE id = ? AND pg_id = ?", id, ctx.pgId());
                if (!own) {
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "HUB_BOOKING_CANCELLED",
                            b.resourceName() + " " + b.date() + " " + b.start() + "-" + b.end()
                                    + (b.member() == null ? "" : " of " + b.member().memberCode()));
                }
                return null;
            });
            res.status(204).send(new byte[0]);
        });
    }

    /** A validated booking slot, as the text stored in the database. */
    private record Slot(String date, String start, String end) {}

    private Slot validateBooking(BookingReq in) {
        Http.Validation v = Http.Validation.start()
                .check(in.resourceId() != null && in.resourceId() > 0, "resourceId", "is required")
                .matches("start", in.start(), HH_MM, "must be a time HH:mm")
                .matches("end", in.end(), HH_MM, "must be a time HH:mm")
                .maxLen("note", Http.trim(in.note()), 200);
        v.validate();
        LocalDate date = Http.date(in.date(), "date");
        LocalTime start = LocalTime.parse(in.start());
        LocalTime end = LocalTime.parse(in.end());
        LocalDate today = deps.today();
        LocalDateTime now = deps.localNow().truncatedTo(ChronoUnit.MINUTES);
        Http.Validation.start()
                .check(!date.isBefore(today) && !date.isAfter(today.plusDays(MAX_DAYS_AHEAD)),
                        "date", "must be between today and " + MAX_DAYS_AHEAD + " days ahead")
                .check(start.getMinute() % 15 == 0, "start", "must be on a 15-minute boundary")
                .check(end.getMinute() % 15 == 0, "end", "must be on a 15-minute boundary")
                .check(!start.isBefore(OPENS), "start", "must be 05:00 or later")
                .check(!end.isAfter(CLOSES), "end", "must be 23:59 or earlier")
                .check(start.isBefore(end), "end", "must be after start")
                .check(!start.isBefore(end) || Duration.between(start, end).compareTo(MAX_BOOKING) <= 0,
                        "end", "a booking can be at most 4 hours")
                .check(!date.equals(today) || !LocalDateTime.of(date, start).isBefore(now),
                        "start", "cannot be in the past")
                .validate();
        return new Slot(date.toString(), in.start(), in.end());
    }
}
