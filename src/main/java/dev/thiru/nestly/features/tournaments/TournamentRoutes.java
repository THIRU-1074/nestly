package dev.thiru.nestly.features.tournaments;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.TxMode;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;

/**
 * /api/tournaments: any member creates and registers; the creator and PG admins start, record
 * results and cancel.
 */
public final class TournamentRoutes {

    public record CreateReq(
            String name, String game, String description, Integer maxPlayers, String registrationClosesAt, String startsAt) {}

    public record ResultReq(Long winnerId, String score) {}

    private final Deps deps;
    private final Tournaments tournaments;

    public TournamentRoutes(Deps deps, Tournaments tournaments) {
        this.deps = deps;
        this.tournaments = tournaments;
    }

    private static void requireManager(Ctx ctx, Tournaments.Row t) {
        if (t.createdBy() != ctx.memberId() && !ctx.isPgAdmin()) {
            throw ApiError.forbidden("Only the organiser or a PG admin can manage this tournament");
        }
    }

    /** Parses an ISO-8601 instant ("Z" or an offset); null if absent or malformed. */
    static Instant instant(String v) {
        if (v == null || v.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(v.strip());
        } catch (DateTimeParseException e) {
            try {
                return OffsetDateTime.parse(v.strip()).toInstant();
            } catch (DateTimeParseException e2) {
                return null;
            }
        }
    }

    public void register(Router r) {
        r.get("/tournaments", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(tournaments.list(deps.db(), ctx.pgId(), ctx.memberId()));
        });

        r.get("/tournaments/leaderboard", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(tournaments.leaderboard(deps.db(), ctx.pgId()));
        });

        r.post("/tournaments", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            CreateReq in = Http.body(req, CreateReq.class);
            Instant closes = instant(in.registrationClosesAt());
            Instant starts = instant(in.startsAt());
            Instant now = deps.now();
            Http.Validation.start()
                    .notBlank("name", in.name())
                    .maxLen("name", Http.trim(in.name()), 60)
                    .notBlank("game", in.game())
                    .maxLen("game", Http.trim(in.game()), 40)
                    .maxLen("description", Http.trim(in.description()), 500)
                    .check(in.maxPlayers() != null && in.maxPlayers() >= 2 && in.maxPlayers() <= 64,
                            "maxPlayers", "must be between 2 and 64")
                    .check(closes != null, "registrationClosesAt", "must be an ISO-8601 instant")
                    .check(starts != null, "startsAt", "must be an ISO-8601 instant")
                    .check(closes == null || closes.isAfter(now), "registrationClosesAt", "must be in the future")
                    .check(starts == null || starts.isAfter(now), "startsAt", "must be in the future")
                    .check(closes == null || starts == null || !closes.isAfter(starts),
                            "registrationClosesAt", "must not be after startsAt")
                    .validate();
            Tournaments.Tournament out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                long id = sql.insert(
                                "INSERT INTO tournaments (pg_id, name, game, description, status, max_players,"
                                        + " registration_closes_at, starts_at, created_by, created_at)"
                                        + " VALUES (?,?,?,?,'REGISTRATION',?,?,?,?,?)",
                                ctx.pgId(), in.name().strip(), in.game().strip(), Http.trim(in.description()),
                                in.maxPlayers(), closes.toString(), starts.toString(), ctx.memberId(), deps.nowText())
                        .orElseThrow();
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "TOURNAMENT_CREATED", in.name().strip());
                return tournaments.view(sql, tournaments.row(sql, ctx.pgId(), id), ctx.memberId());
            });
            res.status(201).json(out);
        });

        r.get("/tournaments/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            res.json(tournaments.detail(deps.db(), ctx.pgId(), id, ctx.memberId()));
        });

        r.post("/tournaments/:id/register", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            Tournaments.Tournament out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Tournaments.Row t = tournaments.row(sql, ctx.pgId(), id);
                if (!"REGISTRATION".equals(t.status())) {
                    throw ApiError.conflict("INVALID_STATE", "Registration is not open");
                }
                Instant closes = instant(t.registrationClosesAt());
                if (closes != null && !deps.now().isBefore(closes)) {
                    throw ApiError.conflict("INVALID_STATE", "Registration has closed");
                }
                var players = tournaments.players(sql, t.id());
                if (!players.contains(ctx.memberId())) {
                    if (players.size() >= t.maxPlayers()) {
                        throw ApiError.conflict("CONFLICT", "This tournament is full");
                    }
                    sql.update(
                            "INSERT INTO tournament_players (tournament_id, member_id, registered_at) VALUES (?,?,?)",
                            t.id(), ctx.memberId(), deps.nowText());
                }
                return tournaments.view(sql, t, ctx.memberId());
            });
            res.json(out);
        });

        r.delete("/tournaments/:id/register", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            Tournaments.Tournament out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Tournaments.Row t = tournaments.row(sql, ctx.pgId(), id);
                if (!"REGISTRATION".equals(t.status())) {
                    throw ApiError.conflict("INVALID_STATE", "You can only withdraw while registration is open");
                }
                sql.update("DELETE FROM tournament_players WHERE tournament_id = ? AND member_id = ?", t.id(), ctx.memberId());
                return tournaments.view(sql, t, ctx.memberId());
            });
            res.json(out);
        });

        r.post("/tournaments/:id/start", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            Tournaments.TournamentDetail out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Tournaments.Row t = tournaments.row(sql, ctx.pgId(), id);
                requireManager(ctx, t);
                tournaments.start(sql, t);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "TOURNAMENT_STARTED", t.name());
                return tournaments.detail(sql, ctx.pgId(), id, ctx.memberId());
            });
            res.json(out);
        });

        r.post("/tournaments/:id/matches/:matchId/result", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            long matchId = Http.id(req, "matchId");
            ResultReq in = Http.body(req, ResultReq.class);
            Http.Validation.start()
                    .check(in.winnerId() != null, "winnerId", "is required")
                    .maxLen("score", Http.trim(in.score()), 40)
                    .validate();
            Tournaments.TournamentDetail out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Tournaments.Row t = tournaments.row(sql, ctx.pgId(), id);
                requireManager(ctx, t);
                tournaments.recordResult(sql, t, matchId, in.winnerId(), in.score());
                Tournaments.Row after = tournaments.row(sql, ctx.pgId(), id);
                if ("COMPLETED".equals(after.status()) && !"COMPLETED".equals(t.status())) {
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "TOURNAMENT_COMPLETED", t.name());
                }
                return tournaments.detail(sql, ctx.pgId(), id, ctx.memberId());
            });
            res.json(out);
        });

        r.post("/tournaments/:id/cancel", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            Tournaments.Tournament out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Tournaments.Row t = tournaments.row(sql, ctx.pgId(), id);
                requireManager(ctx, t);
                if (!"REGISTRATION".equals(t.status()) && !"IN_PROGRESS".equals(t.status())) {
                    throw ApiError.conflict("INVALID_STATE", "This tournament is already " + t.status().toLowerCase());
                }
                sql.update("UPDATE tournaments SET status = 'CANCELLED' WHERE id = ? AND pg_id = ?", t.id(), ctx.pgId());
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "TOURNAMENT_CANCELLED", t.name());
                return tournaments.view(sql, tournaments.row(sql, ctx.pgId(), id), ctx.memberId());
            });
            res.json(out);
        });
    }
}
