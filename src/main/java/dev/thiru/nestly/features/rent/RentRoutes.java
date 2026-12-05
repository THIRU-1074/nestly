package dev.thiru.nestly.features.rent;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.features.files.FileRoutes;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import dev.thiru.nestly.web.Role;
import in.jolt.Router;
import in.jolt.db.DbException;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** /api/rent/** (residents) and /api/manage/rent/** (owner/manager). */
public final class RentRoutes {
    static final Pattern PERIOD = Pattern.compile("\\d{4}-(0[1-9]|1[0-2])");
    static final Pattern UTR = Pattern.compile("[A-Za-z0-9]{6,40}");
    static final List<String> METHODS = List.of("UPI", "CASH", "BANK_TRANSFER", "CHEQUE");
    static final List<String> PAYMENT_STATUSES = List.of("PENDING", "APPROVED", "REJECTED");
    static final List<String> DUE_STATUSES = List.of("DUE", "PARTIAL", "PAID");
    static final int MAX_AMOUNT = 1_000_000;

    public record PaymentReq(Long dueId, Integer amount, String method, String utr, String paidOn, Long proofFileId) {}

    public record RejectReq(String reason) {}

    public record GenerateReq(String period) {}

    public record GenerateRes(int created) {}

    public record ExtraDueReq(Long memberId, String period, Integer amount, String note) {}

    private final Deps deps;
    private final Pgs pgs;
    private final Rent rent;

    public RentRoutes(Deps deps, Pgs pgs, Rent rent) {
        this.deps = deps;
        this.pgs = pgs;
        this.rent = rent;
    }

    private Rent.RentPayment payment(Sql sql, long pgId, long id) {
        Rent.PaymentRow p = sql.queryOne(Rent.PAYMENT_SELECT + " WHERE p.id = ? AND p.pg_id = ?", Rent::payment, id, pgId)
                .orElseThrow(() -> ApiError.notFound("Payment"));
        return rent.view(p, deps.members().all(sql, pgId));
    }

    private Rent.RentDue due(Sql sql, long pgId, long id) {
        Rent.DueRow d = sql.queryOne(Rent.DUE_SELECT + " WHERE d.id = ? AND d.pg_id = ?", Rent::due, id, pgId)
                .orElseThrow(() -> ApiError.notFound("Due"));
        return rent.view(d, deps.members().all(sql, pgId));
    }

    private static String optionalPeriod(String period) {
        if (period == null || period.isBlank()) {
            return null;
        }
        Http.Validation.start().matches("period", period, PERIOD, "must be YYYY-MM").validate();
        return period;
    }

    /**
     * Approve/reject: only PENDING payments, never your own; approval may not take the due's
     * approved total past its amount. Records the reviewer and audits the decision.
     */
    private Rent.RentPayment decide(Ctx ctx, long id, boolean approve, String reason) {
        return deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
            record P(String status, long memberId, long dueId, int amount) {}
            P cur = sql.queryOne("SELECT status, member_id, due_id, amount FROM rent_payments WHERE id = ? AND pg_id = ?",
                            rs -> new P(rs.getString(1), rs.getLong(2), rs.getLong(3), rs.getInt(4)), id, ctx.pgId())
                    .orElseThrow(() -> ApiError.notFound("Payment"));
            if (cur.memberId() == ctx.memberId()) {
                throw ApiError.forbidden("You cannot review your own payment");
            }
            String status = cur.status();
            if (!status.equals("PENDING")) {
                throw ApiError.conflict("INVALID_STATE", "This payment was already " + status.toLowerCase(Locale.ROOT));
            }
            if (approve) {
                Rent.DueRow d = sql.queryOne(Rent.DUE_SELECT + " WHERE d.id = ? AND d.pg_id = ?", Rent::due, cur.dueId(), ctx.pgId())
                        .orElseThrow(() -> ApiError.notFound("Due"));
                if ((long) d.paid() + cur.amount() > d.amount()) {
                    throw ApiError.conflict("INVALID_STATE", "Approving this payment would exceed the due: Rs "
                            + d.paid() + " of Rs " + d.amount() + " is already approved");
                }
            }
            sql.update(
                    "UPDATE rent_payments SET status = ?, reject_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND pg_id = ?",
                    approve ? "APPROVED" : "REJECTED", approve ? null : reason, ctx.memberId(), deps.nowText(), id, ctx.pgId());
            Rent.RentPayment p = payment(sql, ctx.pgId(), id);
            deps.audit().log(sql, ctx.pgId(), ctx.memberId(), approve ? "RENT_APPROVED" : "RENT_REJECTED",
                    "payment " + id + " " + p.member().memberCode() + " " + p.period() + " Rs " + p.amount()
                            + (approve ? "" : ": " + reason));
            return p;
        });
    }

    public void register(Router r) {
        r.get("/rent/me", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.RESIDENT, Role.PG_OWNER, Role.PG_MANAGER);
            Sql sql = deps.db();
            Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
            List<Rent.DueRow> dues = rent.dues(sql, ctx.pgId(), ctx.memberId(), null);
            long outstanding = dues.stream().mapToLong(d -> Math.max(0, d.amount() - d.paid())).sum();
            List<Rent.RentPayment> payments = sql.query(
                            Rent.PAYMENT_SELECT + " WHERE p.pg_id = ? AND p.member_id = ? ORDER BY p.id DESC",
                            Rent::payment, ctx.pgId(), ctx.memberId())
                    .stream().map(p -> rent.view(p, members)).toList();
            res.json(new Rent.MyRent(
                    dues.stream().map(d -> rent.view(d, members)).toList(),
                    payments,
                    pgs.settings(sql, ctx.pgId()).upiId(),
                    outstanding));
        });

        r.post("/rent/payments", (req, res) -> {
            Ctx ctx = Ctx.of(req).require(Role.RESIDENT, Role.PG_OWNER, Role.PG_MANAGER);
            PaymentReq in = Http.body(req, PaymentReq.class);
            String method = in.method();
            String utr = Http.trim(in.utr()).toUpperCase(Locale.ROOT);
            boolean needsUtr = "UPI".equals(method) || "BANK_TRANSFER".equals(method);
            Http.Validation v = Http.Validation.start()
                    .check(in.dueId() != null, "dueId", "is required")
                    .check(in.amount() != null && in.amount() >= 1 && in.amount() <= MAX_AMOUNT, "amount", "must be between 1 and " + MAX_AMOUNT)
                    .check(method != null && METHODS.contains(method), "method", "must be UPI, CASH, BANK_TRANSFER or CHEQUE")
                    .check(in.proofFileId() != null, "proofFileId", "upload a screenshot or receipt photo first");
            if (needsUtr || !utr.isEmpty()) {
                v.matches("utr", utr, UTR, "must be 6-40 letters or digits");
            }
            v.validate();
            LocalDate paidOn = Http.date(in.paidOn(), "paidOn");
            Http.Validation.start()
                    .check(!paidOn.isAfter(deps.today()), "paidOn", "cannot be in the future")
                    .check(!paidOn.isBefore(deps.today().minusYears(1)), "paidOn", "is too far in the past")
                    .validate();
            String storedUtr = "CASH".equals(method) ? "" : utr;
            try {
                Rent.RentPayment out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                    Rent.DueRow d = sql.queryOne(Rent.DUE_SELECT + " WHERE d.id = ? AND d.pg_id = ? AND d.member_id = ?",
                                    Rent::due, in.dueId(), ctx.pgId(), ctx.memberId())
                            .orElseThrow(() -> ApiError.notFound("Due"));
                    if (d.paid() >= d.amount()) {
                        throw ApiError.conflict("INVALID_STATE", "This due is already paid");
                    }
                    long pending = sql.queryOne(
                                    "SELECT COALESCE(SUM(amount), 0) FROM rent_payments WHERE due_id = ? AND pg_id = ? AND status = 'PENDING'",
                                    rs -> rs.getLong(1), d.id(), ctx.pgId())
                            .orElse(0L);
                    long open = Math.max(0, d.amount() - d.paid() - pending);
                    if (in.amount() > open) {
                        throw new ApiError(422, null, "Validation failed", Map.of("amount", open == 0
                                ? "the rest of this due is already awaiting approval"
                                : "must be at most Rs " + open + " (the unpaid balance not already awaiting approval)"));
                    }
                    FileRoutes.requireOwned(sql, ctx, in.proofFileId());
                    long id = sql.insert(
                                    "INSERT INTO rent_payments (pg_id, due_id, member_id, amount, method, utr, paid_on, proof_file_id, status, created_at)"
                                            + " VALUES (?,?,?,?,?,?,?,?,'PENDING',?)",
                                    ctx.pgId(), d.id(), ctx.memberId(), in.amount(), method, storedUtr, paidOn.toString(),
                                    in.proofFileId(), deps.nowText())
                            .orElseThrow();
                    return payment(sql, ctx.pgId(), id);
                });
                res.status(201).json(out);
            } catch (DbException e) {
                if (Codes.isUniqueViolation(e)) {
                    throw ApiError.conflict("DUPLICATE_UTR", "This UTR / reference number was already submitted");
                }
                throw e;
            }
        });

        r.get("/manage/rent/payments", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String status = req.query("status");
            boolean filter = status != null && !status.isBlank();
            Http.Validation.start()
                    .check(!filter || PAYMENT_STATUSES.contains(status), "status", "must be PENDING, APPROVED or REJECTED")
                    .validate();
            Sql sql = deps.db();
            Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
            List<Rent.PaymentRow> rows = filter
                    ? sql.query(Rent.PAYMENT_SELECT + " WHERE p.pg_id = ? AND p.status = ? ORDER BY p.id DESC LIMIT 500",
                            Rent::payment, ctx.pgId(), status)
                    : sql.query(Rent.PAYMENT_SELECT + " WHERE p.pg_id = ? ORDER BY p.id DESC LIMIT 500",
                            Rent::payment, ctx.pgId());
            res.json(rows.stream().map(p -> rent.view(p, members)).toList());
        });

        r.post("/manage/rent/payments/:id/approve", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            res.json(decide(ctx, Http.id(req, "id"), true, null));
        });

        r.post("/manage/rent/payments/:id/reject", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            RejectReq in = Http.body(req, RejectReq.class);
            Http.Validation.start().notBlank("reason", in.reason()).maxLen("reason", Http.trim(in.reason()), 300).validate();
            res.json(decide(ctx, id, false, Http.trim(in.reason())));
        });

        r.get("/manage/rent/dues", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String period = optionalPeriod(req.query("period"));
            String status = req.query("status");
            boolean filter = status != null && !status.isBlank();
            Http.Validation.start()
                    .check(!filter || DUE_STATUSES.contains(status), "status", "must be DUE, PARTIAL or PAID")
                    .validate();
            Sql sql = deps.db();
            Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
            res.json(rent.dues(sql, ctx.pgId(), null, period).stream()
                    .filter(d -> !filter || d.status().equals(status))
                    .map(d -> rent.view(d, members))
                    .toList());
        });

        r.post("/manage/rent/generate", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            GenerateReq in = Http.body(req, GenerateReq.class);
            Http.Validation.start().matches("period", in.period(), PERIOD, "must be YYYY-MM").validate();
            YearMonth period = YearMonth.parse(in.period());
            int created = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                int n = rent.generate(sql, ctx.pgId(), period, pgs.settings(sql, ctx.pgId()).rentDueDay());
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "RENT_GENERATED", period + ": " + n + " dues created");
                return n;
            });
            res.json(new GenerateRes(created));
        });

        r.post("/manage/rent/dues", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            ExtraDueReq in = Http.body(req, ExtraDueReq.class);
            Http.Validation.start()
                    .check(in.memberId() != null, "memberId", "is required")
                    .matches("period", in.period(), PERIOD, "must be YYYY-MM")
                    .check(in.amount() != null && in.amount() >= 1 && in.amount() <= MAX_AMOUNT, "amount", "must be between 1 and " + MAX_AMOUNT)
                    .notBlank("note", in.note())
                    .maxLen("note", Http.trim(in.note()), 200)
                    .validate();
            YearMonth period = YearMonth.parse(in.period());
            Rent.RentDue out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                deps.members().find(sql, ctx.pgId(), in.memberId()).orElseThrow(() -> ApiError.notFound("Member"));
                int dueDay = pgs.settings(sql, ctx.pgId()).rentDueDay();
                String dueDate = period.atDay(Math.min(dueDay, period.lengthOfMonth())).toString();
                long id = sql.insert(
                                "INSERT INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, note, created_at)"
                                        + " VALUES (?,?,?,'EXTRA',?,?,?,?)",
                                ctx.pgId(), in.memberId(), period.toString(), in.amount(), dueDate, Http.trim(in.note()), deps.nowText())
                        .orElseThrow();
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "RENT_EXTRA_ADDED",
                        "member " + in.memberId() + " " + period + " Rs " + in.amount() + ": " + Http.trim(in.note()));
                return due(sql, ctx.pgId(), id);
            });
            res.status(201).json(out);
        });
    }
}
