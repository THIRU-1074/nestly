package dev.thiru.nestly.features.inventory;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.web.ApiError;
import in.jolt.db.Sql;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Kitchen (FOOD) and housekeeping (CLEANING) stock. Quantities are stored as integer thousandths of
 * the unit ("milli") so moves never drift, and exposed as decimals. Costs are integer rupees.
 */
public final class Inventory {
    public static final List<String> CATEGORIES = List.of("FOOD", "CLEANING");
    public static final List<String> UNITS = List.of("kg", "g", "L", "ml", "pcs", "packet", "bottle");
    public static final List<String> KINDS = List.of("PURCHASE", "USE", "WASTE", "ADJUST");
    public static final long MAX_MILLI = 1_000_000_000L; // 1,000,000 units

    /** Mirrors InventoryItem in types.ts. */
    public record Item(
            long id, String name, String category, String unit, double quantity, double reorderLevel, Integer lastPurchaseCost,
            boolean active, boolean low) {}

    /** Mirrors InventoryMove in types.ts. {@code quantity} is as entered (ADJUST: the new count); {@code delta} is signed. */
    public record Move(
            long id, long itemId, String kind, double quantity, double delta, Integer unitCost, Integer totalCost, String note,
            MemberPublic by, String at, Long expenseId) {}

    /** Mirrors InventorySummary in types.ts. Kitchen staff only get the FOOD keys. */
    public record Summary(Map<String, Integer> lowStock, Map<String, Long> purchaseValueThisMonth, long purchaseTotalThisMonth) {}

    record ItemRow(long id, String name, String category, String unit, long qty, long reorder, Integer lastCost, boolean active) {
        Item view() {
            return new Item(id, name, category, unit, decimal(qty), decimal(reorder), lastCost, active, active && qty <= reorder);
        }
    }

    private final Deps deps;

    public Inventory(Deps deps) {
        this.deps = deps;
    }

    public static double decimal(long milli) {
        return milli / 1000.0;
    }

    /** 2500 -> "2.5", 50000 -> "50" (for notes and messages). */
    public static String text(long milli) {
        return BigDecimal.valueOf(milli, 3).stripTrailingZeros().toPlainString();
    }

    /** Exact decimal (max 3 places) to thousandths; null when it has more precision or is out of range. */
    public static Long milli(BigDecimal q) {
        if (q == null) {
            return null;
        }
        BigDecimal m = q.movePointRight(3);
        if (m.stripTrailingZeros().scale() > 0 || m.signum() < 0 || m.compareTo(BigDecimal.valueOf(MAX_MILLI)) > 0) {
            return null;
        }
        return m.longValueExact();
    }

    static final String ITEM_SELECT =
            "SELECT id, name, category, unit, qty_milli, reorder_milli, last_purchase_cost, active FROM inventory_items";

    static ItemRow itemRow(ResultSet rs) throws SQLException {
        int cost = rs.getInt(7);
        Integer lastCost = rs.wasNull() ? null : cost;
        return new ItemRow(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getLong(5), rs.getLong(6),
                lastCost, rs.getInt(8) == 1);
    }

    ItemRow row(Sql sql, long pgId, long id) {
        return sql.queryOne(ITEM_SELECT + " WHERE id = ? AND pg_id = ?", Inventory::itemRow, id, pgId)
                .orElseThrow(() -> ApiError.notFound("Item"));
    }

    List<Item> items(Sql sql, long pgId, String category, boolean lowOnly) {
        List<Object> args = new ArrayList<>(List.of(pgId));
        String where = " WHERE pg_id = ?";
        if (category != null) {
            where += " AND category = ?";
            args.add(category);
        }
        if (lowOnly) {
            where += " AND active = 1 AND qty_milli <= reorder_milli";
        }
        return sql.query(ITEM_SELECT + where + " ORDER BY active DESC, category, name COLLATE NOCASE", Inventory::itemRow,
                        args.toArray())
                .stream().map(ItemRow::view).toList();
    }

    /** Records a move and applies it to the stock; returns the move id. Call inside an IMMEDIATE transaction. */
    long move(Sql sql, long pgId, long actorId, long itemId, String kind, long qty, long delta, Integer unitCost, Integer totalCost,
              String note) {
        long id = sql.insert(
                        "INSERT INTO inventory_moves (pg_id, item_id, kind, qty_milli, delta_milli, unit_cost, total_cost, note, by_id,"
                                + " local_date, at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        pgId, itemId, kind, qty, delta, unitCost, totalCost, note == null ? "" : note, actorId,
                        deps.today().toString(), deps.nowText())
                .orElseThrow();
        sql.update("UPDATE inventory_items SET qty_milli = qty_milli + ? WHERE id = ? AND pg_id = ?", delta, itemId, pgId);
        if ("PURCHASE".equals(kind) && unitCost != null) {
            sql.update("UPDATE inventory_items SET last_purchase_cost = ? WHERE id = ? AND pg_id = ?", unitCost, itemId, pgId);
        }
        return id;
    }

    List<Move> moves(Sql sql, long pgId, long itemId, Long moveId, int limit) {
        record Raw(long id, long itemId, String kind, long qty, long delta, Integer unitCost, Integer totalCost, String note, long by,
                   String at, Long expenseId) {}
        List<Raw> rows = sql.query(
                "SELECT m.id, m.item_id, m.kind, m.qty_milli, m.delta_milli, m.unit_cost, m.total_cost, m.note, m.by_id, m.at,"
                        + " (SELECT e.id FROM expenses e WHERE e.inventory_move_id = m.id AND e.pg_id = m.pg_id)"
                        + " FROM inventory_moves m WHERE m.pg_id = ? AND m.item_id = ?"
                        + (moveId == null ? "" : " AND m.id = " + moveId.longValue())
                        + " ORDER BY m.id DESC LIMIT ?",
                rs -> {
                    int uc = rs.getInt(6);
                    Integer unit = rs.wasNull() ? null : uc;
                    int tc = rs.getInt(7);
                    Integer total = rs.wasNull() ? null : tc;
                    long e = rs.getLong(11);
                    Long expense = rs.wasNull() ? null : e;
                    return new Raw(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getLong(4), rs.getLong(5), unit, total,
                            rs.getString(8), rs.getLong(9), rs.getString(10), expense);
                },
                pgId, itemId, limit);
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        return rows.stream()
                .map(r -> new Move(r.id(), r.itemId(), r.kind(), decimal(r.qty()), decimal(r.delta()), r.unitCost(), r.totalCost(),
                        r.note(), members.get(r.by()), r.at(), r.expenseId()))
                .toList();
    }

    /** Active items at or below their reorder level, optionally of one category. */
    public int lowStock(Sql sql, long pgId, String category) {
        return sql.queryOne(
                        "SELECT COUNT(*) FROM inventory_items WHERE pg_id = ? AND active = 1 AND qty_milli <= reorder_milli"
                                + (category == null ? "" : " AND category = ?"),
                        rs -> rs.getInt(1), category == null ? new Object[] {pgId} : new Object[] {pgId, category})
                .orElse(0);
    }

    Summary summary(Sql sql, long pgId, boolean foodOnly) {
        YearMonth m = YearMonth.from(deps.today());
        Map<String, Integer> low = new LinkedHashMap<>();
        Map<String, Long> value = new LinkedHashMap<>();
        long total = 0;
        for (String c : foodOnly ? List.of("FOOD") : CATEGORIES) {
            low.put(c, lowStock(sql, pgId, c));
            long v = sql.queryOne(
                            "SELECT COALESCE(SUM(mv.total_cost), 0) FROM inventory_moves mv JOIN inventory_items i ON i.id = mv.item_id"
                                    + " WHERE mv.pg_id = ? AND i.pg_id = mv.pg_id AND mv.kind = 'PURCHASE' AND i.category = ?"
                                    + " AND mv.local_date BETWEEN ? AND ?",
                            rs -> rs.getLong(1), pgId, c, m.atDay(1).toString(), m.atEndOfMonth().toString())
                    .orElse(0L);
            value.put(c, v);
            total += v;
        }
        return new Summary(low, value, total);
    }
}
