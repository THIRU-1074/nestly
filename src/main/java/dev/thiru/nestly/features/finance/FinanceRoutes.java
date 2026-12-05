package dev.thiru.nestly.features.finance;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.DbException;
import in.jolt.db.TxMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * /api/manage/bills/**, /api/manage/expenses/** and /api/manage/finance/summary. Owner and manager
 * only: kitchen staff and residents get 403.
 */
public final class FinanceRoutes {
    static final Pattern PERIOD = Pattern.compile("\\d{4}-(0[1-9]|1[0-2])");
    static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMM yyyy", Locale.ENGLISH);

    public record BillReq(
            String name, String category, String vendor, String accountRef, Integer amountEstimate, Integer dueDay, Boolean active) {}

    public record RecordReq(String period, Integer amount, String paidOn, String method, Long billFileId, String note) {}

    public record ExpenseReq(
            String category, String title, String vendor, Integer amount, String expenseDate, String status, String paidOn,
            String method, Long billFileId, String note) {}

    private final Deps deps;
    private final Finance finance;

    public FinanceRoutes(Deps deps, Finance finance) {
        this.deps = deps;
        this.finance = finance;
    }

    static YearMonth period(String v, String field) {
        Http.Validation.start().matches(field, v, PERIOD, "must be YYYY-MM").validate();
        return YearMonth.parse(v);
    }

    private static void validateBill(BillReq in, boolean partial) {
        Http.Validation v = Http.Validation.start();
        if (!partial || in.name() != null) {
            v.notBlank("name", in.name()).maxLen("name", Http.trim(in.name()), 80);
        }
        if (!partial || in.category() != null) {
            v.check(in.category() != null && Finance.CATEGORIES.contains(in.category()), "category", "is not a known category");
        }
        if (!partial || in.dueDay() != null) {
            v.check(in.dueDay() != null && in.dueDay() >= 1 && in.dueDay() <= 28, "dueDay", "must be between 1 and 28");
        }
        v.maxLen("vendor", Http.trim(in.vendor()), 80)
                .maxLen("accountRef", Http.trim(in.accountRef()), 80)
                .check(in.amountEstimate() == null || (in.amountEstimate() >= 0 && in.amountEstimate() <= Finance.MAX_AMOUNT),
                        "amountEstimate", "must be between 0 and " + Finance.MAX_AMOUNT)
                .validate();
    }

    private LocalDate paidOn(String v) {
        LocalDate d = Http.date(v, "paidOn");
        Http.Validation.start()
                .check(!d.isAfter(deps.today()), "paidOn", "cannot be in the future")
                .check(!d.isBefore(deps.today().minusYears(5)), "paidOn", "is too far in the past")
                .validate();
        return d;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }

    public void register(Router r) {
        // ---------------------------------------------------------------- bills
        r.get("/manage/bills", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            res.json(finance.bills(deps.db(), ctx.pgId()));
        });

        r.post("/manage/bills", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            BillReq in = Http.body(req, BillReq.class);
            validateBill(in, false);
            Finance.Bill out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                long id = sql.insert(
                                "INSERT INTO bills (pg_id, name, category, vendor, account_ref, amount_estimate, due_day, active, created_at)"
                                        + " VALUES (?,?,?,?,?,?,?,?,?)",
                                ctx.pgId(), in.name().strip(), in.category(), Http.trim(in.vendor()), Http.trim(in.accountRef()),
                                in.amountEstimate() == null ? 0 : in.amountEstimate(), in.dueDay(),
                                Boolean.FALSE.equals(in.active()) ? 0 : 1, deps.nowText())
                        .orElseThrow();
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "BILL_CREATED", in.name().strip() + " (" + in.category() + ")");
                return finance.bill(sql, ctx.pgId(), id);
            });
            res.status(201).json(out);
        });

        r.patch("/manage/bills/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            BillReq in = Http.body(req, BillReq.class);
            validateBill(in, true);
            Finance.Bill out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                finance.bill(sql, ctx.pgId(), id);
                sql.update(
                        "UPDATE bills SET name = COALESCE(?, name), category = COALESCE(?, category), vendor = COALESCE(?, vendor),"
                                + " account_ref = COALESCE(?, account_ref), amount_estimate = COALESCE(?, amount_estimate),"
                                + " due_day = COALESCE(?, due_day), active = COALESCE(?, active) WHERE id = ? AND pg_id = ?",
                        in.name() == null ? null : in.name().strip(), in.category(),
                        in.vendor() == null ? null : in.vendor().strip(), in.accountRef() == null ? null : in.accountRef().strip(),
                        in.amountEstimate(), in.dueDay(), in.active() == null ? null : (in.active() ? 1 : 0), id, ctx.pgId());
                Finance.Bill b = finance.bill(sql, ctx.pgId(), id);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "BILL_UPDATED", "bill " + id + " " + b.name());
                return b;
            });
            res.json(out);
        });

        r.get("/manage/bills/month", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String p = req.query("period");
            YearMonth period = p == null || p.isBlank() ? YearMonth.from(deps.today()) : period(p, "period");
            res.json(finance.month(deps.db(), ctx.pgId(), period));
        });

        r.post("/manage/bills/:id/record", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            RecordReq in = Http.body(req, RecordReq.class);
            YearMonth period = period(in.period(), "period");
            String method = blankToNull(in.method());
            Http.Validation.start()
                    .check(in.amount() != null && in.amount() >= 1 && in.amount() <= Finance.MAX_AMOUNT, "amount",
                            "must be between 1 and " + Finance.MAX_AMOUNT)
                    .check(method == null || Finance.METHODS.contains(method), "method", "must be CASH, UPI, BANK_TRANSFER, CARD or CHEQUE")
                    .maxLen("note", Http.trim(in.note()), 500)
                    .validate();
            LocalDate paid = in.paidOn() == null || in.paidOn().isBlank() ? null : paidOn(in.paidOn());
            boolean isPaid = paid != null || method != null;
            LocalDate paidOn = isPaid && paid == null ? deps.today() : paid;
            try {
                Finance.Expense out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                    Finance.Bill bill = finance.bill(sql, ctx.pgId(), id);
                    boolean taken = sql.queryOne("SELECT 1 FROM expenses WHERE bill_id = ? AND period = ? AND pg_id = ?",
                                    rs -> true, id, period.toString(), ctx.pgId())
                            .orElse(false);
                    if (taken) {
                        throw ApiError.conflict("CONFLICT", bill.name() + " is already recorded for " + period);
                    }
                    if (in.billFileId() != null) {
                        Finance.requireAdminFile(sql, ctx, in.billFileId());
                    }
                    long eid = finance.insert(sql, ctx.pgId(), ctx.memberId(), new Finance.NewExpense(
                            bill.category(), bill.name() + " - " + period.format(MONTH), bill.vendor(), in.amount(),
                            paidOn == null ? deps.today() : paidOn, isPaid ? "PAID" : "UNPAID", paidOn, method, in.billFileId(),
                            id, period.toString(), null, Http.trim(in.note())));
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "BILL_RECORDED",
                            bill.name() + " " + period + " Rs " + in.amount() + (isPaid ? " paid" : " unpaid"));
                    return finance.expense(sql, ctx.pgId(), eid);
                });
                res.status(201).json(out);
            } catch (DbException e) {
                if (Codes.isUniqueViolation(e)) {
                    throw ApiError.conflict("CONFLICT", "This bill is already recorded for " + period);
                }
                throw e;
            }
        });

        // ---------------------------------------------------------------- expenses
        r.get("/manage/expenses", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            StringBuilder filter = new StringBuilder();
            List<Object> args = new ArrayList<>();
            String from = req.query("from");
            if (from != null && !from.isBlank()) {
                filter.append(" AND e.expense_date >= ?");
                args.add(Http.date(from, "from").toString());
            }
            String to = req.query("to");
            if (to != null && !to.isBlank()) {
                filter.append(" AND e.expense_date <= ?");
                args.add(Http.date(to, "to").toString());
            }
            String category = req.query("category");
            if (category != null && !category.isBlank()) {
                Http.Validation.start().check(Finance.CATEGORIES.contains(category), "category", "is not a known category").validate();
                filter.append(" AND e.category = ?");
                args.add(category);
            }
            String status = req.query("status");
            if (status != null && !status.isBlank()) {
                Http.Validation.start().check("PAID".equals(status) || "UNPAID".equals(status), "status", "must be PAID or UNPAID").validate();
                filter.append(" AND e.status = ?");
                args.add(status);
            }
            res.json(finance.expenses(deps.db(), ctx.pgId(), filter.toString(), args));
        });

        r.post("/manage/expenses", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            ExpenseReq in = Http.body(req, ExpenseReq.class);
            Finance.NewExpense e = validateExpense(in, null);
            Finance.Expense out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                if (e.billFileId() != null) {
                    Finance.requireAdminFile(sql, ctx, e.billFileId());
                }
                long id = finance.insert(sql, ctx.pgId(), ctx.memberId(), e);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "EXPENSE_CREATED",
                        "expense " + id + " " + e.category() + " Rs " + e.amount() + " " + e.status() + ": " + e.title());
                return finance.expense(sql, ctx.pgId(), id);
            });
            res.status(201).json(out);
        });

        r.patch("/manage/expenses/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            ExpenseReq in = Http.body(req, ExpenseReq.class);
            Finance.Expense out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Finance.Expense cur = finance.expense(sql, ctx.pgId(), id);
                Finance.NewExpense e = validateExpense(in, cur);
                if (e.billFileId() != null && !e.billFileId().equals(cur.billFileId())) {
                    Finance.requireAdminFile(sql, ctx, e.billFileId());
                }
                sql.update(
                        "UPDATE expenses SET category = ?, title = ?, vendor = ?, amount = ?, expense_date = ?, status = ?,"
                                + " paid_on = ?, method = ?, bill_file_id = ?, note = ? WHERE id = ? AND pg_id = ?",
                        e.category(), e.title(), e.vendor(), e.amount(), e.expenseDate().toString(), e.status(),
                        e.paidOn() == null ? null : e.paidOn().toString(), e.method(), e.billFileId(), e.note(), id, ctx.pgId());
                String change = !cur.status().equals(e.status()) ? " marked " + e.status()
                        : cur.amount() != e.amount() ? " amount Rs " + cur.amount() + " -> Rs " + e.amount() : " edited";
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "EXPENSE_UPDATED", "expense " + id + change + ": " + e.title());
                return finance.expense(sql, ctx.pgId(), id);
            });
            res.json(out);
        });

        r.delete("/manage/expenses/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Finance.Expense cur = finance.expense(sql, ctx.pgId(), id);
                if (cur.inventoryMoveId() != null) {
                    throw ApiError.conflict("CONFLICT", "This expense belongs to an inventory purchase and cannot be deleted");
                }
                sql.update("DELETE FROM expenses WHERE id = ? AND pg_id = ?", id, ctx.pgId());
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "EXPENSE_DELETED",
                        "expense " + id + " " + cur.category() + " Rs " + cur.amount() + ": " + cur.title());
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        // ---------------------------------------------------------------- summary
        r.get("/manage/finance/summary", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String t = req.query("to");
            String f = req.query("from");
            YearMonth to = t == null || t.isBlank() ? YearMonth.from(deps.today()) : period(t, "to");
            YearMonth from = f == null || f.isBlank() ? to.minusMonths(5) : period(f, "from");
            Http.Validation.start()
                    .check(!from.isAfter(to), "from", "must not be after to")
                    .check(!from.plusMonths(23).isBefore(to), "to", "at most 24 months at a time")
                    .validate();
            res.json(finance.summary(deps.db(), ctx.pgId(), from, to));
        });
    }

    /**
     * Validates a create ({@code cur == null}) or a patch merged onto {@code cur}. PAID needs a paid-on
     * date (defaults to the expense date on create, today when marking paid); UNPAID clears paid-on
     * and method.
     */
    private Finance.NewExpense validateExpense(ExpenseReq in, Finance.Expense cur) {
        boolean create = cur == null;
        String category = in.category() != null ? in.category() : create ? null : cur.category();
        String title = in.title() != null ? in.title().strip() : create ? null : cur.title();
        String vendor = in.vendor() != null ? in.vendor().strip() : create ? "" : cur.vendor();
        Integer amount = in.amount() != null ? in.amount() : create ? null : (Integer) cur.amount();
        String status = in.status() != null ? in.status() : create ? "PAID" : cur.status();
        String method = in.method() != null ? blankToNull(in.method()) : create ? null : cur.method();
        String note = in.note() != null ? in.note().strip() : create ? "" : cur.note();
        Long billFileId = in.billFileId() != null ? in.billFileId() : create ? null : cur.billFileId();
        Http.Validation.start()
                .check(category != null && Finance.CATEGORIES.contains(category), "category", "is not a known category")
                .notBlank("title", title)
                .maxLen("title", title, 120)
                .maxLen("vendor", vendor, 80)
                .check(amount != null && amount >= 1 && amount <= Finance.MAX_AMOUNT, "amount", "must be between 1 and " + Finance.MAX_AMOUNT)
                .check("PAID".equals(status) || "UNPAID".equals(status), "status", "must be PAID or UNPAID")
                .check(method == null || Finance.METHODS.contains(method), "method", "must be CASH, UPI, BANK_TRANSFER, CARD or CHEQUE")
                .maxLen("note", note, 500)
                .validate();
        LocalDate expenseDate = in.expenseDate() != null ? Http.date(in.expenseDate(), "expenseDate")
                : create ? deps.today() : LocalDate.parse(cur.expenseDate());
        Http.Validation.start()
                .check(!expenseDate.isAfter(deps.today().plusYears(1)), "expenseDate", "is too far in the future")
                .check(!expenseDate.isBefore(deps.today().minusYears(5)), "expenseDate", "is too far in the past")
                .validate();
        LocalDate paidOn = null;
        if ("PAID".equals(status)) {
            if (in.paidOn() != null && !in.paidOn().isBlank()) {
                paidOn = paidOn(in.paidOn());
            } else if (!create && cur.paidOn() != null) {
                paidOn = LocalDate.parse(cur.paidOn());
            } else {
                paidOn = create && !expenseDate.isAfter(deps.today()) ? expenseDate : deps.today();
            }
        } else {
            method = null;
        }
        return new Finance.NewExpense(category, title, vendor, amount, expenseDate, status, paidOn, method, billFileId,
                create ? null : cur.billId(), create ? null : cur.period(), create ? null : cur.inventoryMoveId(), note);
    }
}
