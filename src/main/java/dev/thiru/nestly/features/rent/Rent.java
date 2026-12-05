package dev.thiru.nestly.features.rent;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import in.jolt.db.Sql;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Rent dues and payments. A due's {@code paid} is the sum of its APPROVED payments. */
public final class Rent {

    /** Mirrors RentDue in types.ts. */
    public record RentDue(
            long id, MemberPublic member, String period, String kind, int amount, int paid, String status, String dueDate,
            String note) {}

    /** Mirrors RentPayment in types.ts. */
    public record RentPayment(
            long id, long dueId, MemberPublic member, String period, int amount, String method, String utr,
            String paidOn, long proofFileId, String status, String rejectReason, MemberPublic reviewedBy, String createdAt) {}

    /** Mirrors MyRent in types.ts. */
    public record MyRent(List<RentDue> dues, List<RentPayment> payments, String upiId, long outstanding) {}

    record DueRow(long id, long memberId, String period, int amount, int paid, String dueDate, String note, String kind) {
        String status() {
            return Rent.status(amount, paid);
        }
    }

    record PaymentRow(
            long id, long dueId, long memberId, String period, int amount, String method, String utr, String paidOn,
            long proofFileId, String status, String rejectReason, Long reviewedBy, String createdAt) {}

    static final String DUE_SELECT =
            "SELECT d.id, d.member_id, d.period, d.amount,"
                    + " COALESCE((SELECT SUM(p.amount) FROM rent_payments p WHERE p.due_id = d.id AND p.status = 'APPROVED'), 0) AS paid,"
                    + " d.due_date, d.note, d.kind FROM rent_dues d";

    static final String PAYMENT_SELECT =
            "SELECT p.id, p.due_id, p.member_id, d.period, p.amount, p.method, p.utr, p.paid_on, p.proof_file_id,"
                    + " p.status, p.reject_reason, p.reviewed_by, p.created_at"
                    + " FROM rent_payments p JOIN rent_dues d ON d.id = p.due_id";

    static DueRow due(ResultSet rs) throws SQLException {
        return new DueRow(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getInt(4), rs.getInt(5), rs.getString(6), rs.getString(7),
                rs.getString(8));
    }

    static PaymentRow payment(ResultSet rs) throws SQLException {
        long reviewer = rs.getLong(12);
        Long reviewedBy = rs.wasNull() ? null : reviewer;
        return new PaymentRow(
                rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4), rs.getInt(5), rs.getString(6), rs.getString(7),
                rs.getString(8), rs.getLong(9), rs.getString(10), rs.getString(11), reviewedBy, rs.getString(13));
    }

    public static String status(int amount, int paid) {
        if (paid >= amount) {
            return "PAID";
        }
        return paid > 0 ? "PARTIAL" : "DUE";
    }

    private final Deps deps;

    public Rent(Deps deps) {
        this.deps = deps;
    }

    RentDue view(DueRow r, Map<Long, MemberPublic> members) {
        return new RentDue(
                r.id(), members.get(r.memberId()), r.period(), r.kind(), r.amount(), r.paid(), r.status(), r.dueDate(), r.note());
    }

    RentPayment view(PaymentRow p, Map<Long, MemberPublic> members) {
        return new RentPayment(
                p.id(), p.dueId(), members.get(p.memberId()), p.period(), p.amount(), p.method(), p.utr(), p.paidOn(),
                p.proofFileId(), p.status(), p.rejectReason(), p.reviewedBy() == null ? null : members.get(p.reviewedBy()),
                p.createdAt());
    }

    /** Dues of the PG, optionally of one member, newest period first. */
    List<DueRow> dues(Sql sql, long pgId, Long memberId, String period) {
        StringBuilder where = new StringBuilder(" WHERE d.pg_id = ?");
        List<Object> args = new ArrayList<>(List.of(pgId));
        if (memberId != null) {
            where.append(" AND d.member_id = ?");
            args.add(memberId);
        }
        if (period != null) {
            where.append(" AND d.period = ?");
            args.add(period);
        }
        return sql.query(DUE_SELECT + where + " ORDER BY d.period DESC, d.id", Rent::due, args.toArray());
    }

    /** Sum of (amount - paid) over unpaid dues of one member, or of the whole PG when memberId is null. */
    public long outstanding(Sql sql, long pgId, Long memberId) {
        long total = 0;
        for (DueRow d : dues(sql, pgId, memberId, null)) {
            total += Math.max(0, d.amount() - d.paid());
        }
        return total;
    }

    /**
     * Creates one RENT due for {@code period} per ACTIVE RESIDENT with a current allotment. Amount =
     * the member's monthly rent if set, else the room's rent per bed. Idempotent: the unique index
     * on (member, period) for RENT dues makes repeats insert nothing. Returns the number created.
     */
    public int generate(Sql sql, long pgId, YearMonth period, int dueDay) {
        record Candidate(long memberId, int amount) {}
        List<Candidate> rows = sql.query(
                "SELECT m.id, CASE WHEN m.monthly_rent > 0 THEN m.monthly_rent ELSE r.rent_per_bed END"
                        + " FROM members m"
                        + " JOIN allotments a ON a.member_id = m.id AND a.pg_id = m.pg_id AND a.to_date IS NULL"
                        + " JOIN rooms r ON r.id = a.room_id AND r.pg_id = m.pg_id"
                        + " WHERE m.pg_id = ? AND m.role = 'RESIDENT' AND m.status = 'ACTIVE' ORDER BY m.id",
                rs -> new Candidate(rs.getLong(1), rs.getInt(2)),
                pgId);
        String dueDate = period.atDay(Math.min(Math.max(dueDay, 1), period.lengthOfMonth())).toString();
        String now = deps.nowText();
        int created = 0;
        for (Candidate c : rows) {
            if (c.amount() <= 0) {
                continue;
            }
            created += sql.update(
                    "INSERT OR IGNORE INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, note, created_at)"
                            + " VALUES (?,?,?,'RENT',?,?,?,?)",
                    pgId, c.memberId(), period.toString(), c.amount(), dueDate, "Rent for " + period, now);
        }
        return created;
    }

    public int pendingPayments(Sql sql, long pgId) {
        return sql.queryOne("SELECT COUNT(*) FROM rent_payments WHERE pg_id = ? AND status = 'PENDING'", rs -> rs.getInt(1), pgId)
                .orElse(0);
    }
}
