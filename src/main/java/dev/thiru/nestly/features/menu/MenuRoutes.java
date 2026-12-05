package dev.thiru.nestly.features.menu;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.meals.Meals;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * GET /api/menu and PUT /api/manage/menu. A week's cell comes from {@code menu_items} for that
 * week, falling back per cell to the PG's {@code menu_default} template.
 */
public final class MenuRoutes {

    /** Mirrors MenuItem in types.ts. */
    public record MenuItem(String day, String meal, String dishes) {}

    /** Mirrors WeekMenu in types.ts. */
    public record WeekMenu(String weekStart, List<MenuItem> items) {}

    private final Deps deps;

    public MenuRoutes(Deps deps) {
        this.deps = deps;
    }

    static LocalDate weekStart(LocalDate date) {
        return date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
    }

    static LocalDate mondayParam(String value, String field, LocalDate fallback) {
        if (value == null || value.isBlank()) {
            return fallback;
        }
        LocalDate d = Http.date(value, field);
        Http.Validation.start().check(d.getDayOfWeek() == DayOfWeek.MONDAY, field, "must be a Monday").validate();
        return d;
    }

    public static WeekMenu week(Sql sql, long pgId, LocalDate monday) {
        Map<String, String> defaults = new HashMap<>();
        sql.query("SELECT day, meal, dishes FROM menu_default WHERE pg_id = ?",
                rs -> defaults.put(rs.getString(1) + "|" + rs.getString(2), rs.getString(3)), pgId);
        Map<String, String> items = new HashMap<>();
        sql.query("SELECT day, meal, dishes FROM menu_items WHERE pg_id = ? AND week_start = ?",
                rs -> items.put(rs.getString(1) + "|" + rs.getString(2), rs.getString(3)), pgId, monday.toString());
        List<MenuItem> out = new ArrayList<>();
        for (String day : Meals.WEEKDAYS) {
            for (String meal : Meals.MEALS) {
                String k = day + "|" + meal;
                String dishes = items.getOrDefault(k, defaults.get(k));
                if (dishes != null) {
                    out.add(new MenuItem(day, meal, dishes));
                }
            }
        }
        return new WeekMenu(monday.toString(), out);
    }

    /** Dishes served on {@code date} for {@code meal} ("" when none is planned). */
    public static String dishes(Sql sql, long pgId, LocalDate date, String meal) {
        String day = Meals.weekday(date);
        return sql.queryOne("SELECT dishes FROM menu_items WHERE pg_id = ? AND week_start = ? AND day = ? AND meal = ?",
                        rs -> rs.getString(1), pgId, weekStart(date).toString(), day, meal)
                .or(() -> sql.queryOne("SELECT dishes FROM menu_default WHERE pg_id = ? AND day = ? AND meal = ?",
                        rs -> rs.getString(1), pgId, day, meal))
                .orElse("");
    }

    public void register(Router r) {
        r.get("/menu", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            LocalDate monday = mondayParam(req.query("weekStart"), "weekStart", weekStart(deps.today()));
            res.json(week(deps.db(), ctx.pgId(), monday));
        });

        r.put("/manage/menu", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireKitchen();
            WeekMenu in = Http.body(req, WeekMenu.class);
            Http.Validation.start().notBlank("weekStart", in.weekStart()).validate();
            LocalDate monday = mondayParam(in.weekStart(), "weekStart", null);
            List<MenuItem> items = in.items() == null ? List.of() : in.items();
            Http.Validation v = Http.Validation.start().check(items.size() <= 21, "items", "at most 21 items (7 days x 3 meals)");
            for (int i = 0; i < items.size(); i++) {
                MenuItem it = items.get(i);
                String f = "items[" + i + "]";
                v.check(it != null && Meals.WEEKDAYS.contains(it.day()), f + ".day", "must be MON..SUN");
                v.check(it != null && Meals.MEALS.contains(it.meal()), f + ".meal", "must be BREAKFAST, LUNCH or DINNER");
                v.check(it != null && Http.trim(it.dishes()).length() <= 200, f + ".dishes", "must be at most 200 characters");
            }
            v.validate();
            WeekMenu out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                for (MenuItem it : items) {
                    String dishes = Http.trim(it.dishes());
                    if (dishes.isEmpty()) {
                        // An empty cell falls back to the default template.
                        sql.update("DELETE FROM menu_items WHERE pg_id = ? AND week_start = ? AND day = ? AND meal = ?",
                                ctx.pgId(), monday.toString(), it.day(), it.meal());
                    } else {
                        sql.update(
                                "INSERT INTO menu_items (pg_id, week_start, day, meal, dishes) VALUES (?,?,?,?,?)"
                                        + " ON CONFLICT(pg_id, week_start, day, meal) DO UPDATE SET dishes = excluded.dishes",
                                ctx.pgId(), monday.toString(), it.day(), it.meal(), dishes);
                    }
                }
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "MENU_UPDATED", "week of " + monday);
                return week(sql, ctx.pgId(), monday);
            });
            res.json(out);
        });
    }
}
