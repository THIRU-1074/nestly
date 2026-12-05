package dev.thiru.nestly.features.menu;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Menu polls: one vote per member (changing it is allowed while the poll is open). A poll is
 * CLOSED when closed by staff or once {@code closesAt} has passed.
 */
public final class PollRoutes {
    static final Duration MAX_DURATION = Duration.ofDays(60);

    /** Mirrors PollOption in types.ts. */
    public record PollOption(long id, String label, int votes) {}

    /** Mirrors Poll in types.ts. */
    public record Poll(
            long id, String question, List<PollOption> options, String closesAt, String status, Long myVote,
            int totalVotes, MemberPublic createdBy) {}

    public record CreateReq(String question, List<String> options, String closesAt) {}

    public record VoteReq(Long optionId) {}

    private record Row(long id, String question, String closesAt, boolean closed, long createdBy) {}

    private static final String SELECT = "SELECT id, question, closes_at, closed, created_by FROM polls";

    private static Row row(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Row(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getInt(4) != 0, rs.getLong(5));
    }

    private final Deps deps;

    public PollRoutes(Deps deps) {
        this.deps = deps;
    }

    boolean isOpen(Row p) {
        return !p.closed() && deps.now().isBefore(Instant.parse(p.closesAt()));
    }

    /** Number of OPEN polls in the PG (for the dashboard). */
    public static int openCount(Sql sql, long pgId, Instant now) {
        List<String> closes = sql.query("SELECT closes_at FROM polls WHERE pg_id = ? AND closed = 0", rs -> rs.getString(1), pgId);
        return (int) closes.stream().filter(c -> now.isBefore(Instant.parse(c))).count();
    }

    private List<Poll> views(Sql sql, Ctx ctx, List<Row> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
        Set<Long> ids = new HashSet<>();
        rows.forEach(p -> ids.add(p.id()));
        String in = String.join(",", ids.stream().map(String::valueOf).toList());
        record Opt(long pollId, long id, String label, int votes) {}
        Map<Long, List<PollOption>> options = new HashMap<>();
        // ids are longs from our own query, so inlining them is injection-safe.
        sql.query(
                        "SELECT o.poll_id, o.id, o.label, (SELECT COUNT(*) FROM poll_votes v WHERE v.option_id = o.id)"
                                + " FROM poll_options o WHERE o.poll_id IN (" + in + ") ORDER BY o.poll_id, o.ord",
                        rs -> new Opt(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getInt(4)))
                .forEach(o -> options.computeIfAbsent(o.pollId(), k -> new ArrayList<>()).add(new PollOption(o.id(), o.label(), o.votes())));
        Map<Long, Long> mine = new HashMap<>();
        sql.query("SELECT poll_id, option_id FROM poll_votes WHERE member_id = ? AND poll_id IN (" + in + ")",
                rs -> mine.put(rs.getLong(1), rs.getLong(2)), ctx.memberId());
        List<Poll> out = new ArrayList<>();
        for (Row p : rows) {
            List<PollOption> opts = options.getOrDefault(p.id(), List.of());
            int total = opts.stream().mapToInt(PollOption::votes).sum();
            out.add(new Poll(p.id(), p.question(), opts, p.closesAt(), isOpen(p) ? "OPEN" : "CLOSED",
                    mine.get(p.id()), total, members.get(p.createdBy())));
        }
        return out;
    }

    private Row load(Sql sql, Ctx ctx, long id) {
        return sql.queryOne(SELECT + " WHERE id = ? AND pg_id = ?", PollRoutes::row, id, ctx.pgId())
                .orElseThrow(() -> ApiError.notFound("Poll"));
    }

    private Poll poll(Sql sql, Ctx ctx, long id) {
        return views(sql, ctx, List.of(load(sql, ctx, id))).get(0);
    }

    static Instant parseInstant(String v) {
        if (v == null || v.isBlank()) {
            return null;
        }
        try {
            return Instant.parse(v);
        } catch (DateTimeParseException e) {
            try {
                return OffsetDateTime.parse(v).toInstant();
            } catch (DateTimeParseException e2) {
                return null;
            }
        }
    }

    public void register(Router r) {
        r.get("/menu/polls", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            Sql sql = deps.db();
            List<Row> rows = new ArrayList<>(sql.query(SELECT + " WHERE pg_id = ? ORDER BY id DESC LIMIT 100", PollRoutes::row, ctx.pgId()));
            // Open polls first (closing soonest first), then closed ones (most recent first).
            rows.sort(Comparator.comparing((Row p) -> !isOpen(p))
                    .thenComparing((a, b) -> isOpen(a)
                            ? Instant.parse(a.closesAt()).compareTo(Instant.parse(b.closesAt()))
                            : Instant.parse(b.closesAt()).compareTo(Instant.parse(a.closesAt()))));
            res.json(views(sql, ctx, rows));
        });

        r.post("/manage/menu/polls", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireKitchen();
            CreateReq in = Http.body(req, CreateReq.class);
            List<String> options = in.options() == null ? List.of() : in.options().stream().map(Http::trim).toList();
            Instant closesAt = parseInstant(in.closesAt());
            Instant now = deps.now();
            Http.Validation v = Http.Validation.start()
                    .notBlank("question", in.question())
                    .maxLen("question", Http.trim(in.question()), 200)
                    .check(options.size() >= 2 && options.size() <= 8, "options", "give 2 to 8 options")
                    .check(options.stream().noneMatch(String::isEmpty), "options", "options cannot be blank")
                    .check(options.stream().allMatch(o -> o.length() <= 80), "options", "each option is at most 80 characters")
                    .check(new HashSet<>(options).size() == options.size(), "options", "options must be different")
                    .check(closesAt != null, "closesAt", "must be an ISO-8601 instant");
            if (closesAt != null) {
                v.check(closesAt.isAfter(now), "closesAt", "must be in the future")
                        .check(!closesAt.isAfter(now.plus(MAX_DURATION)), "closesAt", "must be within 60 days");
            }
            v.validate();
            Poll out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                long id = sql.insert(
                                "INSERT INTO polls (pg_id, question, closes_at, closed, created_by, created_at) VALUES (?,?,?,0,?,?)",
                                ctx.pgId(), Http.trim(in.question()), closesAt.truncatedTo(ChronoUnit.SECONDS).toString(),
                                ctx.memberId(), deps.nowText())
                        .orElseThrow();
                for (int i = 0; i < options.size(); i++) {
                    sql.update("INSERT INTO poll_options (poll_id, label, ord) VALUES (?,?,?)", id, options.get(i), i);
                }
                return poll(sql, ctx, id);
            });
            res.status(201).json(out);
        });

        r.post("/menu/polls/:id/vote", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            VoteReq in = Http.body(req, VoteReq.class);
            Http.Validation.start().check(in.optionId() != null, "optionId", "is required").validate();
            Poll out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Row p = load(sql, ctx, id);
                if (!isOpen(p)) {
                    throw ApiError.conflict("POLL_CLOSED", "This poll is closed");
                }
                boolean valid = sql.queryOne("SELECT 1 FROM poll_options WHERE id = ? AND poll_id = ?", rs -> true, in.optionId(), id)
                        .orElse(false);
                Http.Validation.start().check(valid, "optionId", "is not an option of this poll").validate();
                sql.update(
                        "INSERT INTO poll_votes (poll_id, member_id, option_id, voted_at) VALUES (?,?,?,?)"
                                + " ON CONFLICT(poll_id, member_id) DO UPDATE SET option_id = excluded.option_id, voted_at = excluded.voted_at",
                        id, ctx.memberId(), in.optionId(), deps.nowText());
                return poll(sql, ctx, id);
            });
            res.json(out);
        });

        r.post("/manage/menu/polls/:id/close", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireKitchen();
            long id = Http.id(req, "id");
            Poll out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                load(sql, ctx, id);
                sql.update("UPDATE polls SET closed = 1 WHERE id = ? AND pg_id = ?", id, ctx.pgId());
                return poll(sql, ctx, id);
            });
            res.json(out);
        });
    }
}
