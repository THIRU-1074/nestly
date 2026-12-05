package dev.thiru.nestly.seed;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.meals.Meals;
import dev.thiru.nestly.features.rent.Rent;
import in.jolt.db.Sql;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.List;
import java.util.Map;

/**
 * Lane A demo data (complaints, meals, rent, menu polls/feedback) for the Sunrise Residency demo PG.
 * Keys of {@code members}: owner, manager, kitchen, r1..r6 (residents, rooms already allotted).
 * Everything is relative to {@code deps.today()} so the demo always looks current.
 */
final class DemoA {
    /** A valid 1x1 PNG, used as the proof image of demo rent payments. */
    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");

    private DemoA() {}

    static void seed(Sql sql, Deps deps, long pgId, Map<String, Long> members) {
        complaints(sql, deps, pgId, members);
        meals(sql, deps, pgId, members);
        rent(sql, deps, pgId, members);
        polls(sql, deps, pgId, members);
        feedback(sql, deps, pgId, members);
    }

    private static String ago(Deps deps, Duration d) {
        return deps.now().minus(d).truncatedTo(ChronoUnit.SECONDS).toString();
    }

    // ------------------------------------------------------------------ complaints

    private static void complaints(Sql sql, Deps deps, long pg, Map<String, Long> m) {
        long wifi = complaint(sql, pg, m.get("r1"), null, "WIFI", "Wi-Fi drops every evening",
                "Second floor signal goes off between 8 and 11 PM almost every day.", "HIGH", "OPEN",
                ago(deps, Duration.ofHours(20)), null);
        comment(sql, pg, wifi, m.get("r1"), "Happens on both my laptop and phone.", null, ago(deps, Duration.ofHours(19)));

        long tap = complaint(sql, pg, m.get("r2"), m.get("manager"), "PLUMBING", "Leaking tap in A-101 bathroom",
                "The tap keeps dripping even when fully closed.", "MEDIUM", "IN_PROGRESS",
                ago(deps, Duration.ofDays(2)), null);
        comment(sql, pg, tap, m.get("manager"), "Plumber booked for tomorrow morning.", "IN_PROGRESS", ago(deps, Duration.ofDays(1)));
        comment(sql, pg, tap, m.get("r2"), "Thanks, I will keep the bathroom unlocked.", null, ago(deps, Duration.ofHours(22)));

        String resolvedAt = ago(deps, Duration.ofDays(1));
        long food = complaint(sql, pg, m.get("r3"), m.get("kitchen"), "FOOD", "Sambar too salty on Tuesday",
                "Lunch sambar was very salty.", "LOW", "RESOLVED", ago(deps, Duration.ofDays(4)), resolvedAt);
        comment(sql, pg, food, m.get("manager"), "Shared with the kitchen team.", "IN_PROGRESS", ago(deps, Duration.ofDays(3)));
        comment(sql, pg, food, m.get("manager"), "Recipe adjusted; please confirm it is better now.", "RESOLVED", resolvedAt);

        long fan = complaint(sql, pg, m.get("r5"), m.get("manager"), "ELECTRICAL", "Ceiling fan making noise",
                "Fan in B-201 rattles at high speed.", "MEDIUM", "CLOSED", ago(deps, Duration.ofDays(9)), ago(deps, Duration.ofDays(7)));
        comment(sql, pg, fan, m.get("manager"), "Electrician tightened the fan blades.", "RESOLVED", ago(deps, Duration.ofDays(7)));
        comment(sql, pg, fan, m.get("r5"), "Working fine now, thank you!", "CLOSED", ago(deps, Duration.ofDays(6)));

        // updated_at = time of the latest activity on each complaint.
        sql.update(
                "UPDATE complaints SET updated_at = (SELECT MAX(cc.created_at) FROM complaint_comments cc WHERE cc.complaint_id = complaints.id)"
                        + " WHERE pg_id = ? AND EXISTS (SELECT 1 FROM complaint_comments cc WHERE cc.complaint_id = complaints.id)",
                pg);
    }

    private static long complaint(Sql sql, long pg, long raisedBy, Long assignee, String category, String title,
                                  String description, String priority, String status, String createdAt, String resolvedAt) {
        return sql.insert(
                        "INSERT INTO complaints (pg_id, raised_by, assignee_id, category, title, description, priority, status,"
                                + " created_at, updated_at, resolved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        pg, raisedBy, assignee, category, title, description, priority, status, createdAt,
                        resolvedAt == null ? createdAt : resolvedAt, resolvedAt)
                .orElseThrow();
    }

    private static void comment(Sql sql, long pg, long complaintId, long author, String body, String statusChange, String at) {
        sql.update(
                "INSERT INTO complaint_comments (pg_id, complaint_id, author_id, body, status_change, created_at) VALUES (?,?,?,?,?,?)",
                pg, complaintId, author, body, statusChange, at);
    }

    // ------------------------------------------------------------------ meals

    private static void meals(Sql sql, Deps deps, long pg, Map<String, Long> m) {
        // WFH residents: lunch at the PG only on Monday and Friday (office days they eat out).
        Map<String, Map<String, Boolean>> wfh = Meals.allIn();
        for (String day : List.of("TUE", "WED", "THU", "SAT", "SUN")) {
            wfh.get(day).put("LUNCH", false);
        }
        // A weekend traveller: no dinner on Saturday and Sunday.
        Map<String, Map<String, Boolean>> weekend = Meals.allIn();
        weekend.get("SAT").put("DINNER", false);
        weekend.get("SUN").put("DINNER", false);
        Map<Long, Map<String, Map<String, Boolean>>> patterns = Map.of(
                m.get("r2"), wfh, m.get("r3"), wfh, m.get("r6"), weekend);
        patterns.forEach((member, p) -> sql.update(
                "INSERT INTO meal_patterns (member_id, pg_id, pattern) VALUES (?,?,?)", member, pg, deps.toJson(p)));

        LocalDate today = deps.today();
        sql.update(
                "INSERT INTO meal_leaves (pg_id, member_id, from_date, to_date, reason, created_at) VALUES (?,?,?,?,?,?)",
                pg, m.get("r4"), today.plusDays(10).toString(), today.plusDays(12).toString(), "Going home for a family function",
                deps.nowText());

        // Two weeks of frozen history so the kitchen's "meals saved" stats have something to show.
        for (LocalDate d = today.minusDays(14); d.isBefore(today); d = d.plusDays(1)) {
            for (int i = 1; i <= 6; i++) {
                long member = m.get("r" + i);
                Map<String, Map<String, Boolean>> p = patterns.get(member);
                for (String meal : Meals.MEALS) {
                    boolean in = p == null || p.get(Meals.weekday(d)).get(meal);
                    sql.update(
                            "INSERT INTO meal_snapshots (pg_id, member_id, date, meal, status, source) VALUES (?,?,?,?,?,?)",
                            pg, member, d.toString(), meal, in ? "IN" : "OUT", p == null ? "DEFAULT" : "PATTERN");
                }
            }
        }
    }

    // ------------------------------------------------------------------ rent

    private static void rent(Sql sql, Deps deps, long pg, Map<String, Long> m) {
        YearMonth period = YearMonth.from(deps.today());
        new Rent(deps).generate(sql, pg, period, 5);
        LocalDate paidOn = deps.today().minusDays(1);
        payment(sql, deps, pg, m.get("r1"), period, "UPI", "412398765432", paidOn, "APPROVED", null, m.get("manager"));
        payment(sql, deps, pg, m.get("r2"), period, "UPI", "412398765999", paidOn, "PENDING", null, null);
        payment(sql, deps, pg, m.get("r3"), period, "BANK_TRANSFER", "HDFCN52026120700", paidOn, "REJECTED",
                "Amount in the screenshot does not match the rent", m.get("manager"));
    }

    private static void payment(Sql sql, Deps deps, long pg, long member, YearMonth period, String method, String utr,
                                LocalDate paidOn, String status, String rejectReason, Long reviewer) {
        record Due(long id, int amount) {}
        Due due = sql.queryOne("SELECT id, amount FROM rent_dues WHERE pg_id = ? AND member_id = ? AND period = ? AND kind = 'RENT'",
                        rs -> new Due(rs.getLong(1), rs.getInt(2)), pg, member, period.toString())
                .orElseThrow();
        long file = sql.insert(
                        "INSERT INTO files (pg_id, uploaded_by, content_type, size, data, created_at) VALUES (?,?,?,?,?,?)",
                        pg, member, "image/png", PNG.length, PNG, deps.nowText())
                .orElseThrow();
        sql.update(
                "INSERT INTO rent_payments (pg_id, due_id, member_id, amount, method, utr, paid_on, proof_file_id, status,"
                        + " reject_reason, reviewed_by, reviewed_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                pg, due.id(), member, due.amount(), method, utr, paidOn.toString(), file, status, rejectReason, reviewer,
                reviewer == null ? null : deps.nowText(), ago(deps, Duration.ofHours(12)));
    }

    // ------------------------------------------------------------------ polls + feedback

    private static void polls(Sql sql, Deps deps, long pg, Map<String, Long> m) {
        Instant closes = deps.now().plus(Duration.ofDays(3)).truncatedTo(ChronoUnit.SECONDS);
        long poll = sql.insert(
                        "INSERT INTO polls (pg_id, question, closes_at, closed, created_by, created_at) VALUES (?,?,?,0,?,?)",
                        pg, "Sunday special lunch next week?", closes.toString(), m.get("kitchen"), deps.nowText())
                .orElseThrow();
        String[] labels = {"Chicken biryani", "Paneer butter masala", "Mutton kuzhambu", "Veg pulao"};
        long[] options = new long[labels.length];
        for (int i = 0; i < labels.length; i++) {
            options[i] = sql.insert("INSERT INTO poll_options (poll_id, label, ord) VALUES (?,?,?)", poll, labels[i], i).orElseThrow();
        }
        long[][] votes = {{m.get("r1"), options[0]}, {m.get("r2"), options[0]}, {m.get("r3"), options[1]}, {m.get("r5"), options[2]}};
        for (long[] v : votes) {
            sql.update("INSERT INTO poll_votes (poll_id, member_id, option_id, voted_at) VALUES (?,?,?,?)", poll, v[0], v[1], deps.nowText());
        }
    }

    private static void feedback(Sql sql, Deps deps, long pg, Map<String, Long> m) {
        String yesterday = deps.today().minusDays(1).toString();
        Object[][] rows = {
            {"r1", yesterday, "LUNCH", 4, "Kootu was great"},
            {"r2", yesterday, "LUNCH", 3, ""},
            {"r5", yesterday, "LUNCH", 2, "Rice was undercooked"},
            {"r1", yesterday, "DINNER", 5, "Loved the dosa"},
            {"r4", yesterday, "DINNER", 4, ""},
        };
        for (Object[] r : rows) {
            sql.update(
                    "INSERT INTO meal_feedback (pg_id, member_id, date, meal, rating, comment, created_at) VALUES (?,?,?,?,?,?,?)",
                    pg, m.get((String) r[0]), r[1], r[2], r[3], r[4], deps.nowText());
        }
    }
}
