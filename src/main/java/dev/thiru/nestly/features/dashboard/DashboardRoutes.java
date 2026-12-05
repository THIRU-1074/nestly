package dev.thiru.nestly.features.dashboard;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.features.auth.Devices;
import dev.thiru.nestly.features.finance.Finance;
import dev.thiru.nestly.features.inventory.Inventory;
import dev.thiru.nestly.features.meals.Meals;
import dev.thiru.nestly.features.menu.PollRoutes;
import dev.thiru.nestly.features.rent.Rent;
import dev.thiru.nestly.web.Ctx;
import in.jolt.Router;
import in.jolt.db.Sql;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * GET /api/dashboard, composed per role. Fields that do not apply to the caller's role are left
 * out of the JSON (they are optional in the contract), never sent as null.
 */
public final class DashboardRoutes {

    /** Mirrors ChatMessage in types.ts (read straight from the chat tables; lane B owns chat routes). */
    public record ChatMessage(long id, long channelId, MemberPublic author, String body, String createdAt, boolean encrypted) {}

    public record Occupancy(int beds, int occupied) {}

    private final Deps deps;
    private final Meals meals;
    private final Rent rent;
    private final Devices devices;

    private final Finance finance;
    private final Inventory inventory;

    public DashboardRoutes(Deps deps, Meals meals, Rent rent, Devices devices) {
        this.deps = deps;
        this.meals = meals;
        this.rent = rent;
        this.devices = devices;
        this.finance = new Finance(deps, rent);
        this.inventory = new Inventory(deps);
    }

    private static int count(Sql sql, String query, Object... args) {
        return sql.queryOne(query, rs -> rs.getInt(1), args).orElse(0);
    }

    List<ChatMessage> announcements(Sql sql, long pgId) {
        record Raw(long id, long channelId, long authorId, String body, String createdAt) {}
        List<Raw> rows = sql.query(
                "SELECT m.id, m.channel_id, m.author_id, m.body, m.created_at FROM chat_messages m"
                        + " JOIN chat_channels c ON c.id = m.channel_id"
                        + " WHERE c.pg_id = ? AND c.kind = 'ANNOUNCEMENTS' AND m.pg_id = ? ORDER BY m.id DESC LIMIT 3",
                rs -> new Raw(rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4), rs.getString(5)),
                pgId, pgId);
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        return rows.stream()
                .map(r -> new ChatMessage(r.id(), r.channelId(), members.get(r.authorId()), r.body(), r.createdAt(), false))
                .toList();
    }

    public void register(Router r) {
        r.get("/dashboard", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            Sql sql = deps.db();
            long pg = ctx.pgId();
            LocalDate today = deps.today();
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("role", ctx.role().name());

            if (ctx.isPgAdmin()) {
                out.put("occupancy", new Occupancy(
                        count(sql, "SELECT COALESCE(SUM(capacity), 0) FROM rooms WHERE pg_id = ?", pg),
                        count(sql, "SELECT COUNT(*) FROM allotments WHERE pg_id = ? AND to_date IS NULL", pg)));
                out.put("pendingPayments", rent.pendingPayments(sql, pg));
                out.put("pendingDevices", devices.list(ctx, "PENDING").size());
                out.put("openComplaints",
                        count(sql, "SELECT COUNT(*) FROM complaints WHERE pg_id = ? AND status IN ('OPEN','IN_PROGRESS')", pg));
                out.put("outstandingRent", rent.outstanding(sql, pg, null));
                // Lane C: bills, expenses, inventory.
                out.put("monthExpenses", finance.monthExpenses(sql, pg));
                out.put("lowStock", inventory.lowStock(sql, pg, null));
                out.put("billsDue", finance.billsDue(sql, pg));
            }
            if (ctx.isKitchen()) {
                out.put("tomorrowHeadcount", meals.headcount(sql, pg, today.plusDays(1)));
                out.put("todayHeadcount", meals.headcount(sql, pg, today));
                out.put("lowStockFood", inventory.lowStock(sql, pg, "FOOD"));
            }
            if (!ctx.isKitchen()) {
                out.put("myOutstanding", rent.outstanding(sql, pg, ctx.memberId()));
                out.put("myTodayMeals", meals.day(sql, pg, ctx.memberId(), today));
                out.put("myOpenComplaints", count(sql,
                        "SELECT COUNT(*) FROM complaints WHERE pg_id = ? AND raised_by = ? AND status IN ('OPEN','IN_PROGRESS')",
                        pg, ctx.memberId()));
            }
            out.put("announcements", announcements(sql, pg));
            out.put("openPolls", PollRoutes.openCount(sql, pg, deps.now()));
            out.put("upcomingTournaments", count(sql,
                    "SELECT COUNT(*) FROM tournaments WHERE pg_id = ? AND status IN ('REGISTRATION','IN_PROGRESS')", pg));
            res.json(out);
        });
    }
}
