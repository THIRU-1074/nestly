package dev.thiru.nestly.features.rooms;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.DbException;
import in.jolt.db.TxMode;
import java.util.List;

/** /api/rooms and /api/manage/rooms|allotments. */
public final class RoomRoutes {

    public record RoomReq(String label, Integer floor, String kind, Integer capacity, Integer rentPerBed, List<String> tags) {}

    public record AllotReq(Long memberId, Long roomId) {}

    private final Deps deps;
    private final Rooms rooms;

    public RoomRoutes(Deps deps, Rooms rooms) {
        this.deps = deps;
        this.rooms = rooms;
    }

    private static void validate(RoomReq in, boolean partial) {
        Http.Validation v = Http.Validation.start();
        if (!partial || in.label() != null) {
            v.notBlank("label", in.label()).maxLen("label", in.label(), 20);
        }
        if (!partial || in.kind() != null) {
            v.check("AC".equals(in.kind()) || "NON_AC".equals(in.kind()), "kind", "must be AC or NON_AC");
        }
        if (!partial || in.capacity() != null) {
            v.check(in.capacity() != null && in.capacity() >= 1 && in.capacity() <= 20, "capacity", "must be between 1 and 20");
        }
        if (in.floor() != null) {
            v.range("floor", in.floor(), -2, 100);
        }
        if (in.rentPerBed() != null) {
            v.range("rentPerBed", in.rentPerBed(), 0, 1_000_000);
        }
        v.validate();
    }

    public void register(Router r) {
        r.get("/rooms", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            String kind = req.query("kind");
            boolean byKind = kind != null && !kind.isBlank();
            Http.Validation.start()
                    .check(!byKind || "AC".equals(kind) || "NON_AC".equals(kind), "kind", "must be AC or NON_AC")
                    .validate();
            String tagQ = req.query("tag");
            String tag = tagQ == null || tagQ.isBlank() ? null : Rooms.normalizeTag(tagQ);
            res.json(rooms.list(deps.db(), ctx.pgId()).stream()
                    .filter(room -> !byKind || room.kind().equals(kind))
                    .filter(room -> tag == null || room.tags().contains(tag))
                    .toList());
        });

        r.post("/manage/rooms", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            RoomReq in = Http.body(req, RoomReq.class);
            validate(in, false);
            List<String> tags = in.tags() == null ? List.of() : Rooms.normalizeTags(in.tags());
            try {
                Rooms.Room room = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                    long id = sql.insert(
                                    "INSERT INTO rooms (pg_id, label, floor, kind, capacity, rent_per_bed, tags) VALUES (?,?,?,?,?,?,?)",
                                    ctx.pgId(), in.label().strip(), in.floor() == null ? 0 : in.floor(), in.kind(), in.capacity(),
                                    in.rentPerBed() == null ? 0 : in.rentPerBed(), rooms.tagsJson(tags))
                            .orElseThrow();
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "ROOM_CREATED", in.label());
                    return rooms.get(sql, ctx.pgId(), id);
                });
                res.status(201).json(room);
            } catch (DbException e) {
                if (Codes.isUniqueViolation(e)) {
                    throw ApiError.conflict("CONFLICT", "A room labelled " + in.label() + " already exists");
                }
                throw e;
            }
        });

        r.patch("/manage/rooms/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            RoomReq in = Http.body(req, RoomReq.class);
            validate(in, true);
            String tagsJson = in.tags() == null ? null : rooms.tagsJson(Rooms.normalizeTags(in.tags()));
            Rooms.Room room;
            try {
                room = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                    Rooms.Room cur = rooms.get(sql, ctx.pgId(), id);
                    if (in.capacity() != null && in.capacity() < cur.occupants().size()) {
                        throw ApiError.conflict("ROOM_FULL", "Capacity cannot be below the " + cur.occupants().size() + " current occupants");
                    }
                    sql.update(
                            "UPDATE rooms SET label = COALESCE(?, label), floor = COALESCE(?, floor), kind = COALESCE(?, kind),"
                                    + " capacity = COALESCE(?, capacity), rent_per_bed = COALESCE(?, rent_per_bed),"
                                    + " tags = COALESCE(?, tags) WHERE id = ? AND pg_id = ?",
                            in.label() == null ? null : in.label().strip(), in.floor(), in.kind(), in.capacity(), in.rentPerBed(),
                            tagsJson, id, ctx.pgId());
                    return rooms.get(sql, ctx.pgId(), id);
                });
            } catch (DbException e) {
                if (Codes.isUniqueViolation(e)) {
                    throw ApiError.conflict("CONFLICT", "A room labelled " + in.label().strip() + " already exists");
                }
                throw e;
            }
            res.json(room);
        });

        r.delete("/manage/rooms/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Rooms.Room cur = rooms.get(sql, ctx.pgId(), id);
                if (!cur.occupants().isEmpty()) {
                    throw ApiError.conflict("CONFLICT", "Vacate the room before deleting it");
                }
                int history = sql.queryOne("SELECT COUNT(*) FROM allotments WHERE room_id = ?", rs -> rs.getInt(1), id).orElse(0);
                if (history > 0) {
                    throw ApiError.conflict("CONFLICT", "This room has allotment history and cannot be deleted");
                }
                sql.update("DELETE FROM rooms WHERE id = ? AND pg_id = ?", id, ctx.pgId());
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "ROOM_DELETED", cur.label());
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        r.post("/manage/allotments", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            AllotReq in = Http.body(req, AllotReq.class);
            Http.Validation.start()
                    .check(in.memberId() != null, "memberId", "is required")
                    .check(in.roomId() != null, "roomId", "is required")
                    .validate();
            res.json(deps.db().inTransaction(TxMode.IMMEDIATE, sql -> rooms.allot(sql, ctx, in.memberId(), in.roomId())));
        });

        r.post("/manage/allotments/vacate", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            AllotReq in = Http.body(req, AllotReq.class);
            Http.Validation.start().check(in.memberId() != null, "memberId", "is required").validate();
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                rooms.vacate(sql, ctx, in.memberId());
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        r.get("/manage/allotments/history", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String m = req.query("memberId");
            Long memberId = null;
            if (m != null && !m.isBlank()) {
                try {
                    memberId = Long.parseLong(m);
                } catch (NumberFormatException e) {
                    throw ApiError.badRequest("memberId must be a number");
                }
            }
            res.json(rooms.history(deps.db(), ctx.pgId(), memberId));
        });
    }
}
