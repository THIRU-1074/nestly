package dev.thiru.nestly.seed;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.finance.Finance;
import dev.thiru.nestly.features.pg.PgSettings;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.features.rent.Rent;
import dev.thiru.nestly.features.utilities.Utilities;
import in.jolt.db.Sql;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.Base64;
import java.util.List;
import java.util.Map;

/**
 * Lane C demo data: room tags, utility policies, meter readings and last month's EB charges, the
 * PG's recurring bills and expenses, and kitchen / cleaning stock. Dates are relative to
 * {@code deps.today()}.
 *
 * <p>Sunrise (SRV) bills electricity per AC room at Rs 9/unit, internet included. Last month's EB
 * dues are generated and already paid (approved), so the demo's outstanding-rent figures stay what
 * lane A's tests expect. Green Nest (GRN) includes electricity and charges Rs 300/resident for
 * internet; no GRN dues are generated.
 */
final class DemoC {
    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=");

    private DemoC() {}

    static void seed(Sql sql, Deps deps, Pgs pgs, long srv, Map<String, Long> m, long grn, Map<String, Long> g) {
        Finance finance = new Finance(deps, new Rent(deps));
        sunriseUtilities(sql, deps, pgs, srv, m);
        sunriseBills(sql, deps, finance, srv, m);
        sunriseInventory(sql, deps, finance, srv, m);
        greenNest(sql, deps, pgs, finance, grn, g);
    }

    /** A date in the current month, never after today. */
    private static LocalDate thisMonth(Deps deps, int day) {
        YearMonth cur = YearMonth.from(deps.today());
        LocalDate d = cur.atDay(Math.min(day, cur.lengthOfMonth()));
        return d.isAfter(deps.today()) ? deps.today() : d;
    }

    private static LocalDate lastMonth(Deps deps, int day) {
        YearMonth last = YearMonth.from(deps.today()).minusMonths(1);
        return last.atDay(Math.min(day, last.lengthOfMonth()));
    }

    private static void tags(Sql sql, Deps deps, long pg, String label, String... tags) {
        sql.update("UPDATE rooms SET tags = ? WHERE pg_id = ? AND label = ?", deps.toJson(List.of(tags)), pg, label);
    }

    private static long roomId(Sql sql, long pg, String label) {
        return sql.queryOne("SELECT id FROM rooms WHERE pg_id = ? AND label = ?", rs -> rs.getLong(1), pg, label).orElseThrow();
    }

    // ------------------------------------------------------------------ Sunrise: tags, EB

    private static void sunriseUtilities(Sql sql, Deps deps, Pgs pgs, long pg, Map<String, Long> m) {
        tags(sql, deps, pg, "A-101", "ATTACHED_BATH", "BALCONY", "GEYSER", "WARDROBE", "FURNISHED");
        tags(sql, deps, pg, "A-102", "COMMON_BATH", "WINDOW", "WARDROBE", "SEMI_FURNISHED");
        tags(sql, deps, pg, "B-201", "ATTACHED_BATH", "WINDOW", "STUDY_TABLE", "WIFI_STRONG", "FURNISHED");
        tags(sql, deps, pg, "B-202", "COMMON_BATH", "BALCONY", "SEMI_FURNISHED");

        PgSettings settings = pgs.settings(sql, pg).withUtilities(new PgSettings.Utilities(
                new PgSettings.Electricity("METERED_PER_ROOM", 9.0, "AC_ROOMS"), PgSettings.Internet.defaults()));
        pgs.save(sql, pg, settings);

        Utilities utilities = new Utilities(deps);
        YearMonth last = YearMonth.from(deps.today()).minusMonths(1);
        long a101 = roomId(sql, pg, "A-101");
        long b201 = roomId(sql, pg, "B-201");
        long manager = m.get("manager");
        // Two months of readings on the AC rooms, so this month's form pre-fills the opening.
        utilities.upsertReading(sql, pg, manager, a101, last.minusMonths(1), 4040, 4120);
        utilities.upsertReading(sql, pg, manager, b201, last.minusMonths(1), 3815, 3870);
        utilities.upsertReading(sql, pg, manager, a101, last, 4120, 4204); // 84 units, 2 residents: Rs 378 each
        utilities.upsertReading(sql, pg, manager, b201, last, 3870, 3931); // 61 units, 1 resident: Rs 549

        Utilities.GenerateRes eb = utilities.generate(sql, pg, "electricity", last, null, false, pgs.settings(sql, pg));
        deps.audit().log(sql, pg, manager, "UTILITY_CHARGES_GENERATED",
                "electricity " + last + " (METERED_PER_ROOM): " + eb.created() + " dues, Rs " + eb.totalCharged());

        // Everyone has paid last month's EB (approved), so outstanding totals are rent only.
        record Due(long id, long memberId, int amount) {}
        List<Due> dues = sql.query("SELECT id, member_id, amount FROM rent_dues WHERE pg_id = ? AND period = ? AND kind = 'EB'",
                rs -> new Due(rs.getLong(1), rs.getLong(2), rs.getInt(3)), pg, last.toString());
        String paidOn = last.atEndOfMonth().toString();
        for (Due d : dues) {
            long file = sql.insert(
                            "INSERT INTO files (pg_id, uploaded_by, content_type, size, data, created_at) VALUES (?,?,?,?,?,?)",
                            pg, d.memberId(), "image/png", PNG.length, PNG, deps.nowText())
                    .orElseThrow();
            sql.update(
                    "INSERT INTO rent_payments (pg_id, due_id, member_id, amount, method, utr, paid_on, proof_file_id, status,"
                            + " reviewed_by, reviewed_at, created_at) VALUES (?,?,?,?,'UPI',?,?,?,'APPROVED',?,?,?)",
                    pg, d.id(), d.memberId(), d.amount(), "EB" + last.toString().replace("-", "") + "U" + d.memberId() + "X77",
                    paidOn, file, manager, deps.nowText(), deps.nowText());
        }
    }

    // ------------------------------------------------------------------ Sunrise: bills, expenses

    private static long bill(Sql sql, Deps deps, long pg, String name, String category, String vendor, String ref, int estimate,
                             int dueDay) {
        return sql.insert(
                        "INSERT INTO bills (pg_id, name, category, vendor, account_ref, amount_estimate, due_day, active, created_at)"
                                + " VALUES (?,?,?,?,?,?,?,1,?)",
                        pg, name, category, vendor, ref, estimate, dueDay, deps.nowText())
                .orElseThrow();
    }

    private static void record(Sql sql, Finance finance, long pg, long by, long billId, String name, String category,
                               String vendor, YearMonth period, int amount, LocalDate paidOn, String method) {
        String title = name + " - " + period.format(java.time.format.DateTimeFormatter.ofPattern("MMM yyyy", java.util.Locale.ENGLISH));
        boolean paid = paidOn != null;
        finance.insert(sql, pg, by, new Finance.NewExpense(category, title, vendor, amount,
                paid ? paidOn : period.atDay(1), paid ? "PAID" : "UNPAID", paidOn, paid ? method : null, null, billId,
                period.toString(), null, ""));
    }

    private static void expense(Sql sql, Finance finance, long pg, long by, String category, String title, String vendor,
                                int amount, LocalDate date, String method, String note) {
        finance.insert(sql, pg, by, new Finance.NewExpense(category, title, vendor, amount, date, "PAID", date, method, null,
                null, null, null, note));
    }

    private static void sunriseBills(Sql sql, Deps deps, Finance finance, long pg, Map<String, Long> m) {
        long owner = m.get("owner");
        long manager = m.get("manager");
        long tneb = bill(sql, deps, pg, "TNEB connection", "ELECTRICITY", "TANGEDCO", "Consumer no. 0421-118-3392", 6500, 10);
        long act = bill(sql, deps, pg, "ACT Fibernet 300 Mbps", "INTERNET", "ACT Fibernet", "Account 1100-8842", 1180, 5);
        long water = bill(sql, deps, pg, "Metro water", "WATER", "Chennai Metro Water", "Tanker + CMWSSB", 900, 15);
        long lpg = bill(sql, deps, pg, "Indane LPG", "GAS", "Indane", "2 commercial cylinders", 3800, 20);
        long cook = bill(sql, deps, pg, "Cook salary", "SALARY", "", "Monthly salary", 15000, 1);

        YearMonth last = YearMonth.from(deps.today()).minusMonths(1);
        YearMonth cur = YearMonth.from(deps.today());
        // Last month: every bill paid.
        record(sql, finance, pg, owner, tneb, "TNEB connection", "ELECTRICITY", "TANGEDCO", last, 6240, lastMonth(deps, 9), "UPI");
        record(sql, finance, pg, manager, act, "ACT Fibernet 300 Mbps", "INTERNET", "ACT Fibernet", last, 1180, lastMonth(deps, 4), "UPI");
        record(sql, finance, pg, manager, water, "Metro water", "WATER", "Chennai Metro Water", last, 850, lastMonth(deps, 14), "CASH");
        record(sql, finance, pg, manager, lpg, "Indane LPG", "GAS", "Indane", last, 3760, lastMonth(deps, 18), "CASH");
        record(sql, finance, pg, owner, cook, "Cook salary", "SALARY", "", last, 15000, lastMonth(deps, 1), "BANK_TRANSFER");
        // This month: three paid, the water bill received but unpaid, the LPG bill still DUE.
        record(sql, finance, pg, owner, cook, "Cook salary", "SALARY", "", cur, 15000, thisMonth(deps, 1), "BANK_TRANSFER");
        record(sql, finance, pg, manager, act, "ACT Fibernet 300 Mbps", "INTERNET", "ACT Fibernet", cur, 1180, thisMonth(deps, 4), "UPI");
        record(sql, finance, pg, owner, tneb, "TNEB connection", "ELECTRICITY", "TANGEDCO", cur, 6610, thisMonth(deps, 6), "UPI");
        record(sql, finance, pg, manager, water, "Metro water", "WATER", "Chennai Metro Water", cur, 900, null, null);

        expense(sql, finance, pg, manager, "MAINTENANCE", "Plumber: A-101 tap washer", "Selvam Plumbing", 850, lastMonth(deps, 22), "CASH",
                "Leaking tap complaint");
        expense(sql, finance, pg, owner, "FURNITURE", "New mattress for B-202", "Sleepwell Velachery", 4200, lastMonth(deps, 12), "CARD", "");
        expense(sql, finance, pg, manager, "MAINTENANCE", "Water tank cleaning", "Clean Tank Services", 1500, lastMonth(deps, 26), "UPI", "");
        expense(sql, finance, pg, manager, "OTHER", "Pest control (quarterly)", "HiCare", 2200, lastMonth(deps, 8), "UPI", "");
        expense(sql, finance, pg, manager, "MAINTENANCE", "Ceiling fan repair, B-201", "Raju Electricals", 450, thisMonth(deps, 3), "CASH",
                "Fan rattling complaint");
    }

    // ------------------------------------------------------------------ Sunrise: inventory

    private static String instant(Deps deps, LocalDate date, int hour) {
        Instant at = date.atTime(hour, 0).atZone(deps.zone()).toInstant();
        return (at.isAfter(deps.now()) ? deps.now() : at).toString();
    }

    private static long item(Sql sql, Deps deps, long pg, String name, String category, String unit, long reorderMilli) {
        return sql.insert(
                        "INSERT INTO inventory_items (pg_id, name, category, unit, qty_milli, reorder_milli, active, created_at)"
                                + " VALUES (?,?,?,?,0,?,1,?)",
                        pg, name, category, unit, reorderMilli, deps.nowText())
                .orElseThrow();
    }

    private static long move(Sql sql, Deps deps, long pg, long item, String kind, long qty, long delta, Integer unitCost,
                             Integer totalCost, String note, long by, LocalDate date) {
        long id = sql.insert(
                        "INSERT INTO inventory_moves (pg_id, item_id, kind, qty_milli, delta_milli, unit_cost, total_cost, note, by_id,"
                                + " local_date, at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        pg, item, kind, qty, delta, unitCost, totalCost, note, by, date.toString(), instant(deps, date, 10))
                .orElseThrow();
        sql.update("UPDATE inventory_items SET qty_milli = qty_milli + ? WHERE id = ?", delta, item);
        if (unitCost != null) {
            sql.update("UPDATE inventory_items SET last_purchase_cost = ? WHERE id = ?", unitCost, item);
        }
        return id;
    }

    /**
     * Two purchase rounds (last month and this month, each recorded as a PAID expense) with usage in
     * between, ending at {@code target}. Quantities are in thousandths of the unit.
     */
    private static void history(Sql sql, Deps deps, Finance finance, long pg, Map<String, Long> m, String name, String category,
                                String unit, long target, long reorder, long buy, int unitCost) {
        long id = item(sql, deps, pg, name, category, unit, reorder);
        long manager = m.get("manager");
        long kitchen = m.get("kitchen");
        String expenseCategory = "FOOD".equals(category) ? "GROCERIES" : "CLEANING_SUPPLIES";
        String vendor = "FOOD".equals(category) ? "Thoraipakkam wholesale market" : "Reliance Smart";
        long used1 = buy * 4 / 5;
        long used2 = (buy - used1) + buy - target;
        int total = (int) Math.round(buy * unitCost / 1000.0);
        String qtyText = dev.thiru.nestly.features.inventory.Inventory.text(buy) + " " + unit;
        long p1 = move(sql, deps, pg, id, "PURCHASE", buy, buy, unitCost, total, "Monthly stock", manager, lastMonth(deps, 3));
        finance.insert(sql, pg, manager, new Finance.NewExpense(expenseCategory, "Purchase: " + name + " " + qtyText, vendor, total,
                lastMonth(deps, 3), "PAID", lastMonth(deps, 3), "CASH", null, null, null, p1, ""));
        move(sql, deps, pg, id, "USE", used1, -used1, null, null, "Kitchen use", "FOOD".equals(category) ? kitchen : manager,
                lastMonth(deps, 20));
        long p2 = move(sql, deps, pg, id, "PURCHASE", buy, buy, unitCost, total, "Monthly stock", manager, thisMonth(deps, 1));
        finance.insert(sql, pg, manager, new Finance.NewExpense(expenseCategory, "Purchase: " + name + " " + qtyText, vendor, total,
                thisMonth(deps, 1), "PAID", thisMonth(deps, 1), "UPI", null, null, null, p2, ""));
        if (used2 > 0) {
            move(sql, deps, pg, id, "USE", used2, -used2, null, null, "Kitchen use", "FOOD".equals(category) ? kitchen : manager,
                    deps.today());
        }
    }

    private static void sunriseInventory(Sql sql, Deps deps, Finance finance, long pg, Map<String, Long> m) {
        // name, unit, target, reorder, buy (thousandths), unit cost (Rs)
        Object[][] food = {
            {"Rice (ponni)", "kg", 42_000L, 25_000L, 50_000L, 58},
            {"Toor dal", "kg", 6_000L, 8_000L, 15_000L, 132},     // low
            {"Sunflower oil", "L", 9_000L, 10_000L, 20_000L, 145}, // low
            {"Onion", "kg", 14_000L, 10_000L, 25_000L, 38},
            {"Tomato", "kg", 4_500L, 6_000L, 15_000L, 30},         // low
            {"Milk", "L", 12_000L, 10_000L, 60_000L, 52},
            {"Wheat atta", "kg", 18_000L, 10_000L, 20_000L, 46},
            {"Sugar", "kg", 5_000L, 3_000L, 10_000L, 44},
            {"Tea powder", "g", 750_000L, 500_000L, 1_000_000L, 1},
            {"Eggs", "pcs", 60_000L, 30_000L, 180_000L, 6},
        };
        for (Object[] f : food) {
            history(sql, deps, finance, pg, m, (String) f[0], "FOOD", (String) f[1], (Long) f[2], (Long) f[3], (Long) f[4], (Integer) f[5]);
        }
        Object[][] cleaning = {
            {"Floor cleaner", "bottle", 3_000L, 4_000L, 6_000L, 189},   // low
            {"Dishwash liquid", "L", 2_500L, 2_000L, 5_000L, 210},
            {"Detergent powder", "kg", 4_000L, 3_000L, 5_000L, 120},
            {"Garbage bags", "packet", 1_000L, 3_000L, 6_000L, 95},     // low
            {"Toilet cleaner", "bottle", 5_000L, 4_000L, 6_000L, 99},
            {"Phenyl", "L", 3_000L, 2_000L, 5_000L, 70},
        };
        for (Object[] c : cleaning) {
            history(sql, deps, finance, pg, m, (String) c[0], "CLEANING", (String) c[1], (Long) c[2], (Long) c[3], (Long) c[4], (Integer) c[5]);
        }
    }

    // ------------------------------------------------------------------ Green Nest

    private static void greenNest(Sql sql, Deps deps, Pgs pgs, Finance finance, long pg, Map<String, Long> g) {
        tags(sql, deps, pg, "G-1", "ATTACHED_BATH", "WARDROBE", "FURNISHED", "GEYSER");
        // The owner bears electricity; internet is a flat Rs 300 per resident.
        pgs.save(sql, pg, pgs.settings(sql, pg).withUtilities(new PgSettings.Utilities(
                PgSettings.Electricity.defaults(), new PgSettings.Internet("FIXED_PER_RESIDENT", 300))));
        long owner = g.get("owner");
        expense(sql, finance, pg, owner, "ELECTRICITY", "TNEB bill", "TANGEDCO", 4820, lastMonth(deps, 10), "UPI", "");
        expense(sql, finance, pg, owner, "GROCERIES", "Monthly groceries", "Velachery market", 6200, lastMonth(deps, 2), "CASH", "");
        expense(sql, finance, pg, owner, "WATER", "Water tanker x2", "Lake View Water Supply", 1200, lastMonth(deps, 16), "CASH", "");
        expense(sql, finance, pg, owner, "GROCERIES", "Vegetables and milk", "Velachery market", 2100, thisMonth(deps, 2), "CASH", "");
    }
}
