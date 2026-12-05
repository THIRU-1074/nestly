package dev.thiru.nestly.features.meals;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import dev.thiru.nestly.web.Role;
import in.jolt.Request;
import in.jolt.Router;
import in.jolt.db.TxMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.Map;

/** /api/meals/**: my meals, pattern, overrides, leaves, kitchen headcount and stats. */
public final class MealRoutes {
    static final int MAX_RANGE_DAYS = 31;
    static final int MAX_LEAVE_DAYS = 60;
    static final int MAX_AHEAD_DAYS = 120;

    public record OverrideReq(String date, String meal, String status) {}

    public record LeaveReq(String from, String to, String reason) {}

    private final Deps deps;
    private final Meals meals;

    public MealRoutes(Deps deps, Meals meals) {
        this.deps = deps;
        this.meals = meals;
    }

    static int intQuery(Request req, String name, int fallback, int min, int max) {
        String v = req.query(name);
        if (v == null || v.isBlank()) {
            return fallback;
        }
        try {
            int n = Integer.parseInt(v.strip());
            if (n >= min && n <= max) {
                return n;
            }
        } catch (NumberFormatException e) {
            // reported below
        }
        throw new ApiError(422, null, "Validation failed", Map.of(name, "must be a number between " + min + " and " + max));
    }

    public void register(Router r) {
        r.get("/meals/me", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            LocalDate today = deps.today();
            LocalDate from = Http.queryDate(req, "from", today);
            LocalDate to = Http.queryDate(req, "to", from.plusDays(6));
            long span = ChronoUnit.DAYS.between(from, to) + 1;
            Http.Validation.start()
                    .check(!to.isBefore(from), "to", "must be on or after from")
                    .check(span <= MAX_RANGE_DAYS, "to", "the range can cover at most " + MAX_RANGE_DAYS + " days")
                    .validate();
            res.json(meals.myMeals(deps.db(), ctx.pgId(), ctx.memberId(), from, to));
        });

        r.put("/meals/me/pattern", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.RESIDENT);
            Map<?, ?> raw = Http.body(req, Map.class);
            Map<String, String> errors = new LinkedHashMap<>();
            Map<String, Map<String, Boolean>> pattern = Meals.normalizePattern(raw, errors);
            if (!errors.isEmpty()) {
                throw new ApiError(422, null, "Validation failed", errors);
            }
            LocalDate today = deps.today();
            Meals.MyMeals out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                // Locked meals keep their status: freeze them before the rules change.
                meals.freeze(sql, ctx.pgId(), ctx.memberId(), today.minusDays(1), today.plusDays(1));
                sql.update(
                        "INSERT INTO meal_patterns (member_id, pg_id, pattern) VALUES (?,?,?)"
                                + " ON CONFLICT(member_id) DO UPDATE SET pattern = excluded.pattern",
                        ctx.memberId(), ctx.pgId(), deps.toJson(pattern));
                return meals.myMeals(sql, ctx.pgId(), ctx.memberId(), today, today.plusDays(6));
            });
            res.json(out);
        });

        r.put("/meals/me/override", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.RESIDENT);
            OverrideReq in = Http.body(req, OverrideReq.class);
            LocalDate date = Http.date(in.date(), "date");
            Http.Validation.start()
                    .check(in.meal() != null && Meals.MEALS.contains(in.meal()), "meal", "must be BREAKFAST, LUNCH or DINNER")
                    .check("IN".equals(in.status()) || "OUT".equals(in.status()), "status", "must be IN or OUT")
                    .check(!date.isAfter(deps.today().plusDays(MAX_AHEAD_DAYS)), "date", "must be within " + MAX_AHEAD_DAYS + " days")
                    .validate();
            Meals.MealDay out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                if (meals.isLocked(sql, ctx.pgId(), date, in.meal())) {
                    throw ApiError.conflict("MEAL_LOCKED", in.meal() + " on " + date + " is past its cut-off");
                }
                meals.freeze(sql, ctx.pgId(), ctx.memberId(), date, date);
                sql.update(
                        "INSERT INTO meal_overrides (pg_id, member_id, date, meal, status, updated_at) VALUES (?,?,?,?,?,?)"
                                + " ON CONFLICT(member_id, date, meal) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at",
                        ctx.pgId(), ctx.memberId(), date.toString(), in.meal(), in.status(), deps.nowText());
                return meals.day(sql, ctx.pgId(), ctx.memberId(), date);
            });
            res.json(out);
        });

        r.get("/meals/me/leaves", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(meals.leaves(deps.db(), ctx.pgId(), ctx.memberId()));
        });

        r.post("/meals/me/leaves", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.RESIDENT);
            LeaveReq in = Http.body(req, LeaveReq.class);
            LocalDate from = Http.date(in.from(), "from");
            LocalDate to = Http.date(in.to(), "to");
            LocalDate today = deps.today();
            Http.Validation.start()
                    .check(!to.isBefore(from), "to", "must be on or after from")
                    .check(ChronoUnit.DAYS.between(from, to) + 1 <= MAX_LEAVE_DAYS, "to", "a leave can be at most " + MAX_LEAVE_DAYS + " days")
                    .check(!to.isBefore(today), "to", "must be today or later")
                    .check(!from.isAfter(today.plusDays(MAX_AHEAD_DAYS)), "from", "must be within " + MAX_AHEAD_DAYS + " days")
                    .maxLen("reason", in.reason(), 200)
                    .validate();
            Meals.Leave out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                // Meals inside the leave that are already locked stay as they were.
                meals.freeze(sql, ctx.pgId(), ctx.memberId(), from, to);
                String now = deps.nowText();
                long id = sql.insert(
                                "INSERT INTO meal_leaves (pg_id, member_id, from_date, to_date, reason, created_at) VALUES (?,?,?,?,?,?)",
                                ctx.pgId(), ctx.memberId(), from.toString(), to.toString(), Http.trim(in.reason()), now)
                        .orElseThrow();
                return new Meals.Leave(id, from.toString(), to.toString(), Http.trim(in.reason()), now);
            });
            res.status(201).json(out);
        });

        r.delete("/meals/me/leaves/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.RESIDENT);
            long id = Http.id(req, "id");
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                record L(String from, String to) {}
                L l = sql.queryOne(
                                "SELECT from_date, to_date FROM meal_leaves WHERE id = ? AND pg_id = ? AND member_id = ?",
                                rs -> new L(rs.getString(1), rs.getString(2)), id, ctx.pgId(), ctx.memberId())
                        .orElseThrow(() -> ApiError.notFound("Leave"));
                LocalDate from = LocalDate.parse(l.from());
                LocalDate to = LocalDate.parse(l.to());
                if (to.isBefore(deps.today())) {
                    throw ApiError.conflict("INVALID_STATE", "A leave that has ended cannot be deleted");
                }
                meals.freeze(sql, ctx.pgId(), ctx.memberId(), from, to);
                sql.update("DELETE FROM meal_leaves WHERE id = ? AND pg_id = ? AND member_id = ?", id, ctx.pgId(), ctx.memberId());
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        r.get("/meals/headcount", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireKitchen();
            LocalDate date = Http.queryDate(req, "date", deps.today());
            res.json(meals.headcount(deps.db(), ctx.pgId(), date));
        });

        r.get("/meals/stats", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireKitchen();
            int days = intQuery(req, "days", 30, 1, 365);
            res.json(meals.stats(deps.db(), ctx.pgId(), days));
        });
    }
}
