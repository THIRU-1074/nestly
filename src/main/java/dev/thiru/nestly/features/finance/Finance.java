package dev.thiru.nestly.features.finance;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.features.rent.Rent;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import in.jolt.db.Sql;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The PG's own money out: recurring bills, expenses, and the monthly income-vs-expense summary.
 * Money is integer rupees. The summary is cash-basis: income = APPROVED rent payments by paid-on
 * month, expenses = PAID expenses by paid-on month.
 */
public final class Finance {
    public static final List<String> CATEGORIES = List.of(
            "ELECTRICITY", "INTERNET", "WATER", "GAS", "GROCERIES", "CLEANING_SUPPLIES", "SALARY", "MAINTENANCE",
            "RENT_LEASE", "FURNITURE", "OTHER");
    public static final List<String> METHODS = List.of("CASH", "UPI", "BANK_TRANSFER", "CARD", "CHEQUE");
    public static final int MAX_AMOUNT = 10_000_000;

    /** Mirrors Bill in types.ts. */
    public record Bill(
            long id, String name, String category, String vendor, String accountRef, int amountEstimate, int dueDay,
            boolean active) {}

    /** Mirrors Expense in types.ts. */
    public record Expense(
            long id, String category, String title, String vendor, int amount, String expenseDate, String status,
            String paidOn, String method, Long billFileId, Long billId, String period, Long inventoryMoveId, String note,
            MemberPublic createdBy, String createdAt) {}

    /** Mirrors BillMonthRow in types.ts. */
    public record BillMonthRow(Bill bill, String period, String dueDate, String status, Expense expense) {}

    /** Mirrors FinanceIncome in types.ts. */
    public record Income(long rent, long eb, long internet, long extra, long total) {}

    /** Mirrors FinanceMonth in types.ts. */
    public record Month(String period, Income income, Map<String, Long> expenses, long expenseTotal, long net) {}

    /** Mirrors FinanceTotals in types.ts. */
    public record Totals(
            Income income, Map<String, Long> expenses, long expenseTotal, long net, long outstandingDues, long unpaidExpenses) {}

    /** Mirrors FinanceSummary in types.ts. */
    public record Summary(String from, String to, List<Month> months, Totals totals) {}

    /** Fields needed to insert an expense. */
    public record NewExpense(
            String category, String title, String vendor, int amount, LocalDate expenseDate, String status, LocalDate paidOn,
            String method, Long billFileId, Long billId, String period, Long inventoryMoveId, String note) {}

    private final Deps deps;
    private final Rent rent;

    public Finance(Deps deps, Rent rent) {
        this.deps = deps;
        this.rent = rent;
    }

    // ------------------------------------------------------------------ bills

    static final String BILL_SELECT =
            "SELECT id, name, category, vendor, account_ref, amount_estimate, due_day, active FROM bills";

    static Bill bill(ResultSet rs) throws SQLException {
        return new Bill(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getInt(6),
                rs.getInt(7), rs.getInt(8) == 1);
    }

    public Bill bill(Sql sql, long pgId, long id) {
        return sql.queryOne(BILL_SELECT + " WHERE id = ? AND pg_id = ?", Finance::bill, id, pgId)
                .orElseThrow(() -> ApiError.notFound("Bill"));
    }

    public List<Bill> bills(Sql sql, long pgId) {
        return sql.query(BILL_SELECT + " WHERE pg_id = ? ORDER BY active DESC, due_day, name COLLATE NOCASE", Finance::bill, pgId);
    }

    static String dueDate(YearMonth period, int dueDay) {
        return period.atDay(Math.min(dueDay, period.lengthOfMonth())).toString();
    }

    /** Each active bill with its expense for {@code period}: RECORDED, DUE (until the due day) or OVERDUE. */
    public List<BillMonthRow> month(Sql sql, long pgId, YearMonth period) {
        Map<Long, Expense> byBill = new HashMap<>();
        for (Expense e : expenses(sql, pgId, " AND e.bill_id IS NOT NULL AND e.period = ?", List.of(period.toString()))) {
            byBill.put(e.billId(), e);
        }
        LocalDate today = deps.today();
        List<BillMonthRow> out = new ArrayList<>();
        for (Bill b : bills(sql, pgId)) {
            Expense e = byBill.get(b.id());
            if (!b.active() && e == null) {
                continue;
            }
            String due = dueDate(period, b.dueDay());
            String status = e != null ? "RECORDED" : today.isAfter(LocalDate.parse(due)) ? "OVERDUE" : "DUE";
            out.add(new BillMonthRow(b, period.toString(), due, status, e));
        }
        return out;
    }

    /** Active bills with nothing recorded for the current month (all are DUE or OVERDUE). */
    public int billsDue(Sql sql, long pgId) {
        String period = YearMonth.from(deps.today()).toString();
        return sql.queryOne(
                        "SELECT COUNT(*) FROM bills b WHERE b.pg_id = ? AND b.active = 1 AND NOT EXISTS"
                                + " (SELECT 1 FROM expenses e WHERE e.bill_id = b.id AND e.period = ? AND e.pg_id = b.pg_id)",
                        rs -> rs.getInt(1), pgId, period)
                .orElse(0);
    }

    // ------------------------------------------------------------------ expenses

    record ExpenseRow(
            long id, String category, String title, String vendor, int amount, String expenseDate, String status, String paidOn,
            String method, Long billFileId, Long billId, String period, Long moveId, String note, long createdBy, String createdAt) {}

    static final String EXPENSE_SELECT =
            "SELECT e.id, e.category, e.title, e.vendor, e.amount, e.expense_date, e.status, e.paid_on, e.method,"
                    + " e.bill_file_id, e.bill_id, e.period, e.inventory_move_id, e.note, e.created_by, e.created_at FROM expenses e";

    private static Long nullableLong(ResultSet rs, int col) throws SQLException {
        long v = rs.getLong(col);
        return rs.wasNull() ? null : v;
    }

    static ExpenseRow expenseRow(ResultSet rs) throws SQLException {
        return new ExpenseRow(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getInt(5), rs.getString(6),
                rs.getString(7), rs.getString(8), rs.getString(9), nullableLong(rs, 10), nullableLong(rs, 11), rs.getString(12),
                nullableLong(rs, 13), rs.getString(14), rs.getLong(15), rs.getString(16));
    }

    private static Expense view(ExpenseRow r, Map<Long, MemberPublic> members) {
        return new Expense(r.id(), r.category(), r.title(), r.vendor(), r.amount(), r.expenseDate(), r.status(), r.paidOn(),
                r.method(), r.billFileId(), r.billId(), r.period(), r.moveId(), r.note(), members.get(r.createdBy()), r.createdAt());
    }

    /** Expenses of the PG with an extra SQL filter (starting with " AND"), newest first, max 500. */
    public List<Expense> expenses(Sql sql, long pgId, String filter, List<Object> filterArgs) {
        List<Object> args = new ArrayList<>();
        args.add(pgId);
        args.addAll(filterArgs);
        List<ExpenseRow> rows = sql.query(
                EXPENSE_SELECT + " WHERE e.pg_id = ?" + filter + " ORDER BY e.expense_date DESC, e.id DESC LIMIT 500",
                Finance::expenseRow, args.toArray());
        if (rows.isEmpty()) {
            return List.of();
        }
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        return rows.stream().map(r -> view(r, members)).toList();
    }

    public Expense expense(Sql sql, long pgId, long id) {
        ExpenseRow r = sql.queryOne(EXPENSE_SELECT + " WHERE e.id = ? AND e.pg_id = ?", Finance::expenseRow, id, pgId)
                .orElseThrow(() -> ApiError.notFound("Expense"));
        return view(r, deps.members().all(sql, pgId));
    }

    public long insert(Sql sql, long pgId, long actorId, NewExpense e) {
        return sql.insert(
                        "INSERT INTO expenses (pg_id, category, title, vendor, amount, expense_date, status, paid_on, method,"
                                + " bill_file_id, bill_id, period, inventory_move_id, note, created_by, created_at)"
                                + " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        pgId, e.category(), e.title(), e.vendor() == null ? "" : e.vendor(), e.amount(), e.expenseDate().toString(),
                        e.status(), e.paidOn() == null ? null : e.paidOn().toString(), e.method(), e.billFileId(), e.billId(),
                        e.period(), e.inventoryMoveId(), e.note() == null ? "" : e.note(), actorId, deps.nowText())
                .orElseThrow();
    }

    /**
     * A bill scan/photo may be referenced when it is in the caller's PG and was uploaded by the caller
     * or by another owner/manager (a manager may attach the owner's upload, never a resident's).
     */
    public static void requireAdminFile(Sql sql, Ctx ctx, long fileId) {
        boolean ok = sql.queryOne(
                        "SELECT 1 FROM files f JOIN members m ON m.id = f.uploaded_by AND m.pg_id = f.pg_id"
                                + " WHERE f.id = ? AND f.pg_id = ? AND (f.uploaded_by = ? OR m.role IN ('PG_OWNER','PG_MANAGER'))",
                        rs -> true, fileId, ctx.pgId(), ctx.memberId())
                .orElse(false);
        if (!ok) {
            throw new ApiError(422, null, "Validation failed", Map.of("billFileId", "upload the bill file first"));
        }
    }

    /** Total of PAID expenses whose paid-on date is in the current month (PG local). */
    public long monthExpenses(Sql sql, long pgId) {
        YearMonth m = YearMonth.from(deps.today());
        return sql.queryOne(
                        "SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE pg_id = ? AND status = 'PAID' AND paid_on BETWEEN ? AND ?",
                        rs -> rs.getLong(1), pgId, m.atDay(1).toString(), m.atEndOfMonth().toString())
                .orElse(0L);
    }

    // ------------------------------------------------------------------ summary

    private static Map<String, Long> zeroCategories() {
        Map<String, Long> m = new LinkedHashMap<>();
        for (String c : CATEGORIES) {
            m.put(c, 0L);
        }
        return m;
    }

    private static Income income(Map<String, Long> byKind) {
        long rentIn = byKind.getOrDefault("RENT", 0L);
        long eb = byKind.getOrDefault("EB", 0L);
        long net = byKind.getOrDefault("INTERNET", 0L);
        long extra = byKind.getOrDefault("EXTRA", 0L);
        return new Income(rentIn, eb, net, extra, rentIn + eb + net + extra);
    }

    public Summary summary(Sql sql, long pgId, YearMonth from, YearMonth to) {
        String start = from.atDay(1).toString();
        String end = to.atEndOfMonth().toString();
        record Cell(String period, String key, long amount) {}
        List<Cell> incomeCells = sql.query(
                "SELECT substr(p.paid_on, 1, 7), d.kind, SUM(p.amount) FROM rent_payments p JOIN rent_dues d ON d.id = p.due_id"
                        + " WHERE p.pg_id = ? AND d.pg_id = p.pg_id AND p.status = 'APPROVED' AND p.paid_on BETWEEN ? AND ?"
                        + " GROUP BY 1, 2",
                rs -> new Cell(rs.getString(1), rs.getString(2), rs.getLong(3)), pgId, start, end);
        List<Cell> expenseCells = sql.query(
                "SELECT substr(paid_on, 1, 7), category, SUM(amount) FROM expenses"
                        + " WHERE pg_id = ? AND status = 'PAID' AND paid_on BETWEEN ? AND ? GROUP BY 1, 2",
                rs -> new Cell(rs.getString(1), rs.getString(2), rs.getLong(3)), pgId, start, end);

        Map<String, Map<String, Long>> incomeBy = new HashMap<>();
        Map<String, Long> incomeAll = new HashMap<>();
        for (Cell c : incomeCells) {
            incomeBy.computeIfAbsent(c.period(), k -> new HashMap<>()).merge(c.key(), c.amount(), Long::sum);
            incomeAll.merge(c.key(), c.amount(), Long::sum);
        }
        Map<String, Map<String, Long>> expenseBy = new HashMap<>();
        Map<String, Long> expenseAll = zeroCategories();
        for (Cell c : expenseCells) {
            expenseBy.computeIfAbsent(c.period(), k -> zeroCategories()).merge(c.key(), c.amount(), Long::sum);
            expenseAll.merge(c.key(), c.amount(), Long::sum);
        }

        List<Month> months = new ArrayList<>();
        for (YearMonth m = from; !m.isAfter(to); m = m.plusMonths(1)) {
            String p = m.toString();
            Income in = income(incomeBy.getOrDefault(p, Map.of()));
            Map<String, Long> ex = expenseBy.getOrDefault(p, zeroCategories());
            long exTotal = ex.values().stream().mapToLong(Long::longValue).sum();
            months.add(new Month(p, in, ex, exTotal, in.total() - exTotal));
        }
        Income totalIn = income(incomeAll);
        long totalEx = expenseAll.values().stream().mapToLong(Long::longValue).sum();
        long unpaid = sql.queryOne("SELECT COALESCE(SUM(amount), 0) FROM expenses WHERE pg_id = ? AND status = 'UNPAID'",
                        rs -> rs.getLong(1), pgId)
                .orElse(0L);
        Totals totals = new Totals(totalIn, expenseAll, totalEx, totalIn.total() - totalEx, rent.outstanding(sql, pgId, null), unpaid);
        return new Summary(from.toString(), to.toString(), months, totals);
    }
}
