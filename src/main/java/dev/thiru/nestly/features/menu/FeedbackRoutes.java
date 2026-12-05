package dev.thiru.nestly.features.menu;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.features.meals.Meals;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Meal feedback: one rating per member + date + meal (upsert); summary for kitchen roles. */
public final class FeedbackRoutes {
    static final int WINDOW_DAYS = 7;
    static final int MAX_SUMMARY_DAYS = 62;

    public record FeedbackReq(String date, String meal, Integer rating, String comment) {}

    /** Mirrors Feedback in types.ts. */
    public record Feedback(long id, String date, String meal, int rating, String comment, MemberPublic by, String createdAt) {}

    /** Mirrors FeedbackSummary in types.ts. */
    public record FeedbackSummary(String date, String meal, String dishes, double avg, int count, List<Feedback> comments) {}

    private record Row(long id, long memberId, String date, String meal, int rating, String comment, String createdAt) {}

    private static final String SELECT = "SELECT id, member_id, date, meal, rating, comment, created_at FROM meal_feedback";

    private static Row row(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Row(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getInt(5), rs.getString(6), rs.getString(7));
    }

    private static Feedback view(Row r, Map<Long, MemberPublic> members) {
        return new Feedback(r.id(), r.date(), r.meal(), r.rating(), r.comment(), members.get(r.memberId()), r.createdAt());
    }

    private final Deps deps;

    public FeedbackRoutes(Deps deps) {
        this.deps = deps;
    }

    public void register(Router r) {
        r.post("/menu/feedback", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            FeedbackReq in = Http.body(req, FeedbackReq.class);
            LocalDate date = Http.date(in.date(), "date");
            LocalDate today = deps.today();
            Http.Validation.start()
                    .check(!date.isAfter(today), "date", "cannot be in the future")
                    .check(!date.isBefore(today.minusDays(WINDOW_DAYS)), "date", "must be within the last " + WINDOW_DAYS + " days")
                    .check(in.meal() != null && Meals.MEALS.contains(in.meal()), "meal", "must be BREAKFAST, LUNCH or DINNER")
                    .check(in.rating() != null && in.rating() >= 1 && in.rating() <= 5, "rating", "must be 1 to 5")
                    .maxLen("comment", Http.trim(in.comment()), 500)
                    .validate();
            Feedback out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                sql.update(
                        "INSERT INTO meal_feedback (pg_id, member_id, date, meal, rating, comment, created_at) VALUES (?,?,?,?,?,?,?)"
                                + " ON CONFLICT(member_id, date, meal) DO UPDATE SET rating = excluded.rating,"
                                + " comment = excluded.comment, created_at = excluded.created_at",
                        ctx.pgId(), ctx.memberId(), date.toString(), in.meal(), in.rating(), Http.trim(in.comment()), deps.nowText());
                Row saved = sql.queryOne(SELECT + " WHERE pg_id = ? AND member_id = ? AND date = ? AND meal = ?",
                                FeedbackRoutes::row, ctx.pgId(), ctx.memberId(), date.toString(), in.meal())
                        .orElseThrow();
                MemberPublic me = deps.members().find(sql, ctx.pgId(), ctx.memberId()).orElseThrow();
                return view(saved, Map.of(me.id(), me));
            });
            res.json(out);
        });

        r.get("/menu/feedback/me", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            Sql sql = deps.db();
            MemberPublic me = deps.members().find(sql, ctx.pgId(), ctx.memberId()).orElseThrow();
            List<Feedback> out = sql.query(SELECT + " WHERE pg_id = ? AND member_id = ? ORDER BY date DESC, id DESC LIMIT 30",
                            FeedbackRoutes::row, ctx.pgId(), ctx.memberId())
                    .stream().map(f -> view(f, Map.of(me.id(), me))).toList();
            res.json(out);
        });

        r.get("/menu/feedback/summary", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireKitchen();
            LocalDate today = deps.today();
            LocalDate to = Http.queryDate(req, "to", today);
            LocalDate from = Http.queryDate(req, "from", to.minusDays(6));
            Http.Validation.start()
                    .check(!to.isBefore(from), "to", "must be on or after from")
                    .check(ChronoUnit.DAYS.between(from, to) + 1 <= MAX_SUMMARY_DAYS, "to", "the range can cover at most " + MAX_SUMMARY_DAYS + " days")
                    .validate();
            Sql sql = deps.db();
            Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
            List<Row> rows = sql.query(SELECT + " WHERE pg_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id",
                    FeedbackRoutes::row, ctx.pgId(), from.toString(), to.toString());
            Map<String, List<Row>> groups = new LinkedHashMap<>();
            for (Row f : rows) {
                groups.computeIfAbsent(f.date() + "|" + f.meal(), k -> new ArrayList<>()).add(f);
            }
            List<FeedbackSummary> out = new ArrayList<>();
            List<String> keys = new ArrayList<>(groups.keySet());
            // Newest date first; within a day breakfast, lunch, dinner.
            keys.sort((a, b) -> {
                String[] x = a.split("\\|");
                String[] y = b.split("\\|");
                int c = y[0].compareTo(x[0]);
                return c != 0 ? c : Integer.compare(Meals.MEALS.indexOf(x[1]), Meals.MEALS.indexOf(y[1]));
            });
            for (String k : keys) {
                List<Row> g = groups.get(k);
                String[] parts = k.split("\\|");
                double avg = Math.round(g.stream().mapToInt(Row::rating).average().orElse(0) * 10) / 10.0;
                List<Feedback> comments = g.stream()
                        .filter(f -> f.comment() != null && !f.comment().isBlank())
                        .map(f -> view(f, members))
                        .toList();
                out.add(new FeedbackSummary(parts[0], parts[1], MenuRoutes.dishes(sql, ctx.pgId(), LocalDate.parse(parts[0]), parts[1]),
                        avg, g.size(), comments));
            }
            res.json(out);
        });
    }
}
