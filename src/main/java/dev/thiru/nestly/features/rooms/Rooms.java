package dev.thiru.nestly.features.rooms;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.core.Members;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import in.jolt.db.Sql;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Rooms, beds and the member-to-room allotment history. */
public final class Rooms {

    /** Mirrors Room in types.ts. */
    public record Room(
            long id, String label, int floor, String kind, int capacity, int rentPerBed, List<MemberPublic> occupants) {}

    public record AllotmentHistory(long memberId, String displayName, String room, String from, String to) {}

    private final Deps deps;

    public Rooms(Deps deps) {
        this.deps = deps;
    }

    private record Raw(long id, String label, int floor, String kind, int capacity, int rent) {}

    private static final String SELECT = "SELECT id, label, floor, kind, capacity, rent_per_bed FROM rooms";

    private static Raw raw(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Raw(rs.getLong(1), rs.getString(2), rs.getInt(3), rs.getString(4), rs.getInt(5), rs.getInt(6));
    }

    public List<Room> list(Sql sql, long pgId) {
        List<Raw> rows = sql.query(SELECT + " WHERE pg_id = ? ORDER BY floor, label COLLATE NOCASE", Rooms::raw, pgId);
        Map<Long, List<MemberPublic>> occ = occupants(sql, pgId);
        List<Room> out = new ArrayList<>();
        for (Raw r : rows) {
            out.add(new Room(r.id(), r.label(), r.floor(), r.kind(), r.capacity(), r.rent(), occ.getOrDefault(r.id(), List.of())));
        }
        return out;
    }

    public Room get(Sql sql, long pgId, long roomId) {
        Raw r = sql.queryOne(SELECT + " WHERE pg_id = ? AND id = ?", Rooms::raw, pgId, roomId)
                .orElseThrow(() -> ApiError.notFound("Room"));
        return new Room(r.id(), r.label(), r.floor(), r.kind(), r.capacity(), r.rent(), occupants(sql, pgId).getOrDefault(r.id(), List.of()));
    }

    private Map<Long, List<MemberPublic>> occupants(Sql sql, long pgId) {
        record Occ(long roomId, MemberPublic m) {}
        List<Occ> list = sql.query(
                "SELECT a.room_id, m.id, m.member_code, m.display_name, m.role, r.label AS room"
                        + " FROM allotments a JOIN members m ON m.id = a.member_id JOIN rooms r ON r.id = a.room_id"
                        + " WHERE a.pg_id = ? AND a.to_date IS NULL ORDER BY m.display_name COLLATE NOCASE",
                rs -> new Occ(rs.getLong(1), Members.map(rs)),
                pgId);
        Map<Long, List<MemberPublic>> out = new HashMap<>();
        for (Occ o : list) {
            out.computeIfAbsent(o.roomId(), k -> new ArrayList<>()).add(o.m());
        }
        return out;
    }

    /** Puts a member in a room, closing their current allotment. 409 ROOM_FULL when no bed is free. */
    public Room allot(Sql sql, Ctx ctx, long memberId, long roomId) {
        Room room = get(sql, ctx.pgId(), roomId);
        String status = sql.queryOne(
                        "SELECT status FROM members WHERE id = ? AND pg_id = ?", rs -> rs.getString(1), memberId, ctx.pgId())
                .orElseThrow(() -> ApiError.notFound("Member"));
        if (status.equals("INACTIVE")) {
            throw ApiError.conflict("INVALID_STATE", "Reactivate the member before allotting a room");
        }
        Optional<Long> current = sql.queryOne(
                "SELECT room_id FROM allotments WHERE member_id = ? AND to_date IS NULL", rs -> rs.getLong(1), memberId);
        if (current.isPresent() && current.get() == roomId) {
            return room;
        }
        if (room.occupants().size() >= room.capacity()) {
            throw ApiError.conflict("ROOM_FULL", "Room " + room.label() + " has no free bed");
        }
        String today = deps.today().toString();
        sql.update("UPDATE allotments SET to_date = ? WHERE member_id = ? AND to_date IS NULL", today, memberId);
        sql.update(
                "INSERT INTO allotments (pg_id, member_id, room_id, from_date) VALUES (?,?,?,?)",
                ctx.pgId(), memberId, roomId, today);
        deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "ROOM_ALLOTTED", "member " + memberId + " -> " + room.label());
        return get(sql, ctx.pgId(), roomId);
    }

    public void vacate(Sql sql, Ctx ctx, long memberId) {
        int n = sql.update(
                "UPDATE allotments SET to_date = ? WHERE member_id = ? AND pg_id = ? AND to_date IS NULL",
                deps.today().toString(), memberId, ctx.pgId());
        if (n > 0) {
            deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "ROOM_VACATED", "member " + memberId);
        }
    }

    public List<AllotmentHistory> history(Sql sql, long pgId, Long memberId) {
        String where = memberId == null ? "" : " AND a.member_id = " + memberId.longValue();
        return sql.query(
                "SELECT a.member_id, m.display_name, r.label, a.from_date, a.to_date FROM allotments a"
                        + " JOIN members m ON m.id = a.member_id JOIN rooms r ON r.id = a.room_id"
                        + " WHERE a.pg_id = ?" + where + " ORDER BY a.id DESC LIMIT 300",
                rs -> new AllotmentHistory(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5)),
                pgId);
    }
}
