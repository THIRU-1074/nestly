package dev.thiru.nestly.features.meals;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.core.Members;
import dev.thiru.nestly.features.pg.PgSettings.MealCutoff;
import dev.thiru.nestly.features.pg.Pgs;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Meal attendance (food-waste prevention).
 *
 * <p>Resolution per (member, date, meal): a LEAVE covering the date gives OUT; else an OVERRIDE;
 * else the member's weekly PATTERN; else DEFAULT (IN). Eaters are ACTIVE RESIDENTs.
 *
 * <p>A meal on date D locks at {@code (D + cutoff.dayOffset)} at {@code cutoff.time}, PG local time.
 * Once locked a cell is frozen: before any member change (pattern, override, leave create/delete)
 * that member's locked-but-unsnapshotted cells in the affected dates are written to
 * {@code meal_snapshots}, and a scheduled job snapshots every eater around today. Locked cells read
 * from the snapshot when one exists, so later edits never change a locked meal.
 */
public final class Meals {
    public static final List<String> MEALS = List.of("BREAKFAST", "LUNCH", "DINNER");
    public static final List<String> WEEKDAYS = List.of("MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN");
    private static final System.Logger LOG = System.getLogger("nestly");

    /** Mirrors MealCell in types.ts. */
    public record MealCell(String status, String source, boolean locked) {}

    /** Mirrors MealDay in types.ts. */
    public record MealDay(String date, Map<String, MealCell> meals) {}

    /** Mirrors MyMeals in types.ts. */
    public record MyMeals(List<MealDay> days, Map<String, Map<String, Boolean>> pattern, Map<String, MealCutoff> cutoffs) {}

    /** Mirrors Leave in types.ts. */
    public record Leave(long id, String from, String to, String reason, String createdAt) {}

    /** Mirrors HeadcountMeal in types.ts. */
    public record HeadcountMeal(int in, int out, int total, boolean locked, List<MemberPublic> outList) {}

    /** Mirrors Headcount in types.ts. */
    public record Headcount(String date, Map<String, HeadcountMeal> meals) {}

    /** Mirrors MealStats in types.ts. */
    public record MealStats(int days, int platesSkipped, long estimatedSavings, Map<String, Integer> byMeal) {}

    private final Deps deps;
    private final Pgs pgs;

    public Meals(Deps deps, Pgs pgs) {
        this.deps = deps;
        this.pgs = pgs;
    }

    // ------------------------------------------------------------------ locking

    /** The local date-time at which {@code meal} on {@code date} locks. */
    public static LocalDateTime lockAt(LocalDate date, MealCutoff cutoff) {
        return LocalDateTime.of(date.plusDays(cutoff.dayOffset()), LocalTime.parse(cutoff.time()));
    }

    public static String weekday(LocalDate date) {
        return WEEKDAYS.get(date.getDayOfWeek().getValue() - 1);
    }

    private static String key(long memberId, String date, String meal) {
        return memberId + "|" + date + "|" + meal;
    }

    /** A pattern where every meal is IN. */
    public static Map<String, Map<String, Boolean>> allIn() {
        Map<String, Map<String, Boolean>> p = new LinkedHashMap<>();
        for (String d : WEEKDAYS) {
            Map<String, Boolean> day = new LinkedHashMap<>();
            for (String m : MEALS) {
                day.put(m, true);
            }
            p.put(d, day);
        }
        return p;
    }

    /**
     * Normalises a parsed WeeklyPattern: unknown keys and non-boolean values are reported in
     * {@code errors} (field -> message); missing cells default to IN.
     */
    public static Map<String, Map<String, Boolean>> normalizePattern(Map<?, ?> raw, Map<String, String> errors) {
        Map<String, Map<String, Boolean>> out = allIn();
        if (raw == null) {
            return out;
        }
        for (Map.Entry<?, ?> e : raw.entrySet()) {
            String day = String.valueOf(e.getKey());
            if (!WEEKDAYS.contains(day)) {
                errors.putIfAbsent(day, "is not a weekday (MON..SUN)");
                continue;
            }
            if (!(e.getValue() instanceof Map<?, ?> meals)) {
                errors.putIfAbsent(day, "must be an object of meal -> boolean");
                continue;
            }
            for (Map.Entry<?, ?> me : meals.entrySet()) {
                String meal = String.valueOf(me.getKey());
                if (!MEALS.contains(meal)) {
                    errors.putIfAbsent(day + "." + meal, "is not a meal");
                } else if (me.getValue() instanceof Boolean b) {
                    out.get(day).put(meal, b);
                } else {
                    errors.putIfAbsent(day + "." + meal, "must be true or false");
                }
            }
        }
        return out;
    }

    private Map<String, Map<String, Boolean>> parsePattern(String json) {
        try {
            return normalizePattern(deps.fromJson(json, Map.class), new HashMap<>());
        } catch (RuntimeException e) {
            return allIn();
        }
    }

    // ------------------------------------------------------------------ resolution

    /** Everything needed to resolve cells for some members over a date range (five queries). */
    final class Book {
        final Map<String, MealCutoff> cutoffs;
        final LocalDateTime now;
        final Map<Long, Map<String, Map<String, Boolean>>> patterns = new HashMap<>();
        final Map<String, String> overrides = new HashMap<>();
        final Map<Long, List<LocalDate[]>> leaves = new HashMap<>();
        final Map<String, String[]> snapshots = new HashMap<>();

        Book(Map<String, MealCutoff> cutoffs, LocalDateTime now) {
            this.cutoffs = cutoffs;
            this.now = now;
        }

        boolean locked(LocalDate date, String meal) {
            return !now.isBefore(lockAt(date, cutoffs.get(meal)));
        }

        /** {status, source} from the live rules, ignoring snapshots. */
        String[] live(long memberId, LocalDate date, String meal) {
            for (LocalDate[] l : leaves.getOrDefault(memberId, List.of())) {
                if (!date.isBefore(l[0]) && !date.isAfter(l[1])) {
                    return new String[] {"OUT", "LEAVE"};
                }
            }
            String ov = overrides.get(key(memberId, date.toString(), meal));
            if (ov != null) {
                return new String[] {ov, "OVERRIDE"};
            }
            Map<String, Map<String, Boolean>> p = patterns.get(memberId);
            if (p != null) {
                return new String[] {Boolean.TRUE.equals(p.get(weekday(date)).get(meal)) ? "IN" : "OUT", "PATTERN"};
            }
            return new String[] {"IN", "DEFAULT"};
        }

        MealCell cell(long memberId, LocalDate date, String meal) {
            boolean locked = locked(date, meal);
            if (locked) {
                String[] snap = snapshots.get(key(memberId, date.toString(), meal));
                if (snap != null) {
                    return new MealCell(snap[0], snap[1], true);
                }
            }
            String[] l = live(memberId, date, meal);
            return new MealCell(l[0], l[1], locked);
        }

        MealDay day(long memberId, LocalDate date) {
            Map<String, MealCell> cells = new LinkedHashMap<>();
            for (String meal : MEALS) {
                cells.put(meal, cell(memberId, date, meal));
            }
            return new MealDay(date.toString(), cells);
        }
    }

    /** Loads the rules of one member ({@code memberId}) or of the whole PG ({@code null}). */
    Book load(Sql sql, long pgId, Long memberId, LocalDate from, LocalDate to) {
        Book b = new Book(pgs.settings(sql, pgId).mealCutoffs(), deps.localNow());
        String mf = memberId == null ? "" : " AND member_id = ?";
        Object[] base = memberId == null ? new Object[] {pgId} : new Object[] {pgId, memberId};
        Object[] ranged = memberId == null
                ? new Object[] {pgId, from.toString(), to.toString()}
                : new Object[] {pgId, memberId, from.toString(), to.toString()};

        record P(long member, String json) {}
        for (P p : sql.query("SELECT member_id, pattern FROM meal_patterns WHERE pg_id = ?" + mf,
                rs -> new P(rs.getLong(1), rs.getString(2)), base)) {
            b.patterns.put(p.member(), parsePattern(p.json()));
        }
        sql.query("SELECT member_id, date, meal, status FROM meal_overrides WHERE pg_id = ?" + mf + " AND date BETWEEN ? AND ?",
                rs -> b.overrides.put(key(rs.getLong(1), rs.getString(2), rs.getString(3)), rs.getString(4)), ranged);
        Object[] leaveArgs = memberId == null
                ? new Object[] {pgId, to.toString(), from.toString()}
                : new Object[] {pgId, memberId, to.toString(), from.toString()};
        sql.query("SELECT member_id, from_date, to_date FROM meal_leaves WHERE pg_id = ?" + mf + " AND from_date <= ? AND to_date >= ?",
                rs -> b.leaves.computeIfAbsent(rs.getLong(1), k -> new ArrayList<>())
                        .add(new LocalDate[] {LocalDate.parse(rs.getString(2)), LocalDate.parse(rs.getString(3))}),
                leaveArgs);
        sql.query("SELECT member_id, date, meal, status, source FROM meal_snapshots WHERE pg_id = ?" + mf + " AND date BETWEEN ? AND ?",
                rs -> b.snapshots.put(key(rs.getLong(1), rs.getString(2), rs.getString(3)),
                        new String[] {rs.getString(4), rs.getString(5)}),
                ranged);
        return b;
    }

    private static List<Long> eaterIds(Sql sql, long pgId) {
        return sql.query("SELECT id FROM members WHERE pg_id = ? AND role = 'RESIDENT' AND status = 'ACTIVE'",
                rs -> rs.getLong(1), pgId);
    }

    /**
     * Snapshots the currently locked cells in {@code [from, to]} that have no snapshot yet, for one
     * member or (memberId null) every eater of the PG. Call inside an IMMEDIATE transaction BEFORE
     * changing a member's pattern, overrides or leaves. Returns the number of rows written.
     */
    public int freeze(Sql sql, long pgId, Long memberId, LocalDate from, LocalDate to) {
        // Cut-off offsets are 0 or -1 days, so nothing after tomorrow can be locked yet.
        LocalDate hi = to.isAfter(deps.today().plusDays(1)) ? deps.today().plusDays(1) : to;
        if (hi.isBefore(from)) {
            return 0;
        }
        Book b = load(sql, pgId, memberId, from, hi);
        List<Long> members = memberId == null ? eaterIds(sql, pgId) : List.of(memberId);
        int written = 0;
        for (LocalDate d = from; !d.isAfter(hi); d = d.plusDays(1)) {
            for (String meal : MEALS) {
                if (!b.locked(d, meal)) {
                    continue;
                }
                for (long m : members) {
                    if (b.snapshots.containsKey(key(m, d.toString(), meal))) {
                        continue;
                    }
                    String[] l = b.live(m, d, meal);
                    written += sql.update(
                            "INSERT OR IGNORE INTO meal_snapshots (pg_id, member_id, date, meal, status, source) VALUES (?,?,?,?,?,?)",
                            pgId, m, d.toString(), meal, l[0], l[1]);
                }
            }
        }
        return written;
    }

    /** Scheduled job: freezes every eater's locked meals of yesterday, today and tomorrow. */
    public void snapshotJob() {
        LocalDate today = deps.today();
        List<Long> pgIds = deps.db().query("SELECT id FROM pgs WHERE status = 'ACTIVE'", rs -> rs.getLong(1));
        for (long pgId : pgIds) {
            try {
                deps.db().inTransaction(TxMode.IMMEDIATE, sql -> freeze(sql, pgId, null, today.minusDays(1), today.plusDays(1)));
            } catch (RuntimeException e) {
                LOG.log(System.Logger.Level.WARNING, "meal snapshot failed for pg " + pgId, e);
            }
        }
    }

    // ------------------------------------------------------------------ views

    public Map<String, MealCutoff> cutoffs(Sql sql, long pgId) {
        return pgs.settings(sql, pgId).mealCutoffs();
    }

    public Map<String, Map<String, Boolean>> pattern(Sql sql, long pgId, long memberId) {
        return sql.queryOne("SELECT pattern FROM meal_patterns WHERE member_id = ? AND pg_id = ?",
                        rs -> rs.getString(1), memberId, pgId)
                .map(this::parsePattern)
                .orElseGet(Meals::allIn);
    }

    public MyMeals myMeals(Sql sql, long pgId, long memberId, LocalDate from, LocalDate to) {
        Book b = load(sql, pgId, memberId, from, to);
        List<MealDay> days = new ArrayList<>();
        for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1)) {
            days.add(b.day(memberId, d));
        }
        return new MyMeals(days, pattern(sql, pgId, memberId), b.cutoffs);
    }

    public MealDay day(Sql sql, long pgId, long memberId, LocalDate date) {
        return load(sql, pgId, memberId, date, date).day(memberId, date);
    }

    /** True when {@code meal} on {@code date} is past its cut-off for this PG. */
    public boolean isLocked(Sql sql, long pgId, LocalDate date, String meal) {
        return !deps.localNow().isBefore(lockAt(date, cutoffs(sql, pgId).get(meal)));
    }

    public Headcount headcount(Sql sql, long pgId, LocalDate date) {
        List<MemberPublic> eaters = sql.query(
                Members.PUBLIC_SELECT + " WHERE m.pg_id = ? AND m.role = 'RESIDENT' AND m.status = 'ACTIVE'"
                        + " ORDER BY m.display_name COLLATE NOCASE",
                Members::map, pgId);
        Book b = load(sql, pgId, null, date, date);
        Map<String, HeadcountMeal> meals = new LinkedHashMap<>();
        for (String meal : MEALS) {
            int in = 0;
            List<MemberPublic> outList = new ArrayList<>();
            for (MemberPublic m : eaters) {
                if (b.cell(m.id(), date, meal).status().equals("IN")) {
                    in++;
                } else {
                    outList.add(m);
                }
            }
            meals.put(meal, new HeadcountMeal(in, outList.size(), eaters.size(), b.locked(date, meal), outList));
        }
        return new Headcount(date.toString(), meals);
    }

    public MealStats stats(Sql sql, long pgId, int days) {
        LocalDate today = deps.today();
        Map<String, Integer> byMeal = new LinkedHashMap<>();
        for (String meal : MEALS) {
            byMeal.put(meal, 0);
        }
        sql.query("SELECT meal, COUNT(*) FROM meal_snapshots WHERE pg_id = ? AND status = 'OUT' AND date > ? AND date <= ? GROUP BY meal",
                rs -> byMeal.put(rs.getString(1), rs.getInt(2)),
                pgId, today.minusDays(days).toString(), today.toString());
        int plates = byMeal.values().stream().mapToInt(Integer::intValue).sum();
        long cost = pgs.settings(sql, pgId).mealCostPerPlate();
        return new MealStats(days, plates, plates * cost, byMeal);
    }

    public List<Leave> leaves(Sql sql, long pgId, long memberId) {
        return sql.query(
                "SELECT id, from_date, to_date, reason, created_at FROM meal_leaves"
                        + " WHERE pg_id = ? AND member_id = ? AND to_date >= ? ORDER BY from_date, id",
                rs -> new Leave(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5)),
                pgId, memberId, deps.today().minusDays(30).toString());
    }
}
