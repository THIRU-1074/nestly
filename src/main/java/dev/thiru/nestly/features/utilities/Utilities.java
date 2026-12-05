package dev.thiru.nestly.features.utilities;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.features.pg.PgSettings;
import dev.thiru.nestly.web.ApiError;
import in.jolt.db.Sql;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.YearMonth;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Utility charges (electricity "EB" and internet) billed to residents as rent dues of kind EB /
 * INTERNET, following the PG's {@link PgSettings.Utilities} policy. Amounts are whole rupees,
 * rounded up per person. Generation is idempotent per member, period and kind (unique index).
 */
public final class Utilities {
    private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("MMM yyyy", Locale.ENGLISH);

    /** Mirrors UtilityChargeLine in types.ts. {@code units} is the whole room's consumption (metered only). */
    public record ChargeLine(MemberPublic member, String roomLabel, Integer units, int amount, boolean alreadyBilled) {}

    /** Mirrors UtilityGenerateRes in types.ts. */
    public record GenerateRes(
            String utility, String period, String mode, boolean dryRun, List<ChargeLine> lines, int created,
            long totalCharged, List<String> missingReadings) {}

    /** Mirrors MeterReadingRow in types.ts. */
    public record MeterRow(
            long roomId, String roomLabel, String kind, boolean billable, int residents, Integer opening, Integer closing,
            Integer units, boolean recorded) {}

    /** An ACTIVE RESIDENT with a current allotment. */
    record Resident(long memberId, long roomId, String roomLabel, String roomKind) {}

    private final Deps deps;

    public Utilities(Deps deps) {
        this.deps = deps;
    }

    static String monthLabel(YearMonth p) {
        return p.format(MONTH);
    }

    static String rate(double r) {
        return BigDecimal.valueOf(r).stripTrailingZeros().toPlainString();
    }

    /** Utility dues for period P fall due on the rent due day of the month after P (billed in arrears). */
    static String dueDate(YearMonth period, int dueDay) {
        YearMonth next = period.plusMonths(1);
        return next.atDay(Math.min(Math.max(dueDay, 1), next.lengthOfMonth())).toString();
    }

    List<Resident> residents(Sql sql, long pgId, boolean acOnly) {
        return sql.query(
                "SELECT m.id, r.id, r.label, r.kind FROM members m"
                        + " JOIN allotments a ON a.member_id = m.id AND a.pg_id = m.pg_id AND a.to_date IS NULL"
                        + " JOIN rooms r ON r.id = a.room_id AND r.pg_id = m.pg_id"
                        + " WHERE m.pg_id = ? AND m.role = 'RESIDENT' AND m.status = 'ACTIVE'"
                        + (acOnly ? " AND r.kind = 'AC'" : "")
                        + " ORDER BY r.floor, r.label COLLATE NOCASE, m.id",
                rs -> new Resident(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4)),
                pgId);
    }

    // ------------------------------------------------------------------ meter readings

    record Reading(long roomId, int opening, int closing) {}

    Map<Long, Reading> readings(Sql sql, long pgId, YearMonth period) {
        Map<Long, Reading> out = new HashMap<>();
        for (Reading r : sql.query("SELECT room_id, opening, closing FROM meter_readings WHERE pg_id = ? AND period = ?",
                rs -> new Reading(rs.getLong(1), rs.getInt(2), rs.getInt(3)), pgId, period.toString())) {
            out.put(r.roomId(), r);
        }
        return out;
    }

    /** Every room of the PG; unrecorded rooms get the previous period's closing as their opening. */
    public List<MeterRow> meterRows(Sql sql, long pgId, YearMonth period, PgSettings.Electricity policy) {
        record RoomRow(long id, String label, String kind) {}
        List<RoomRow> rooms = sql.query("SELECT id, label, kind FROM rooms WHERE pg_id = ? ORDER BY floor, label COLLATE NOCASE",
                rs -> new RoomRow(rs.getLong(1), rs.getString(2), rs.getString(3)), pgId);
        Map<Long, Integer> residents = new HashMap<>();
        for (Resident r : residents(sql, pgId, false)) {
            residents.merge(r.roomId(), 1, Integer::sum);
        }
        Map<Long, Reading> cur = readings(sql, pgId, period);
        Map<Long, Reading> prev = readings(sql, pgId, period.minusMonths(1));
        boolean acOnly = "AC_ROOMS".equals(policy.appliesTo());
        List<MeterRow> out = new ArrayList<>();
        for (RoomRow room : rooms) {
            Reading r = cur.get(room.id());
            Reading p = prev.get(room.id());
            boolean billable = !acOnly || "AC".equals(room.kind());
            if (r != null) {
                out.add(new MeterRow(room.id(), room.label(), room.kind(), billable, residents.getOrDefault(room.id(), 0),
                        r.opening(), r.closing(), r.closing() - r.opening(), true));
            } else {
                out.add(new MeterRow(room.id(), room.label(), room.kind(), billable, residents.getOrDefault(room.id(), 0),
                        p == null ? null : p.closing(), null, null, false));
            }
        }
        return out;
    }

    /** Previous period's closing for a room, or null. */
    Integer previousClosing(Sql sql, long pgId, long roomId, YearMonth period) {
        return sql.queryOne("SELECT closing FROM meter_readings WHERE pg_id = ? AND room_id = ? AND period = ?",
                        rs -> rs.getInt(1), pgId, roomId, period.minusMonths(1).toString())
                .orElse(null);
    }

    public void upsertReading(Sql sql, long pgId, long actorId, long roomId, YearMonth period, int opening, int closing) {
        sql.update(
                "INSERT INTO meter_readings (pg_id, room_id, period, opening, closing, updated_by, updated_at) VALUES (?,?,?,?,?,?,?)"
                        + " ON CONFLICT (pg_id, room_id, period) DO UPDATE SET opening = excluded.opening,"
                        + " closing = excluded.closing, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
                pgId, roomId, period.toString(), opening, closing, actorId == 0 ? null : actorId, deps.nowText());
    }

    // ------------------------------------------------------------------ generation

    private record Planned(Resident resident, Integer units, int amount, String note) {}

    /**
     * Computes (and unless {@code dryRun}, inserts) the charges for {@code utility} ("electricity" or
     * "internet"). Call inside an IMMEDIATE transaction. 409 INVALID_STATE when the policy is
     * INCLUDED; 422 when SPLIT_EQUAL has no positive totalBill.
     */
    public GenerateRes generate(Sql sql, long pgId, String utility, YearMonth period, Integer totalBill, boolean dryRun,
                                PgSettings settings) {
        boolean eb = "electricity".equals(utility);
        String kind = eb ? "EB" : "INTERNET";
        String label = eb ? "EB" : "Internet";
        String month = monthLabel(period);
        PgSettings.Utilities u = settings.utilities();
        String mode = eb ? u.electricity().mode() : u.internet().mode();
        if ("INCLUDED".equals(mode)) {
            throw ApiError.conflict("INVALID_STATE",
                    (eb ? "Electricity" : "Internet") + " is included in rent for this PG: nothing is charged to residents");
        }
        boolean split = "SPLIT_EQUAL".equals(mode);
        if (split && (totalBill == null || totalBill <= 0)) {
            throw new ApiError(422, null, "Validation failed", Map.of("totalBill", "enter the bill amount to split (more than 0)"));
        }
        boolean acOnly = eb && "AC_ROOMS".equals(u.electricity().appliesTo());
        List<Resident> eligible = residents(sql, pgId, acOnly);

        List<Planned> planned = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        if (split) {
            if (!eligible.isEmpty()) {
                int each = BigDecimal.valueOf(totalBill)
                        .divide(BigDecimal.valueOf(eligible.size()), 0, RoundingMode.CEILING).intValueExact();
                String note = label + " " + month + ": bill ₹" + totalBill + " split " + eligible.size() + " ways";
                for (Resident r : eligible) {
                    planned.add(new Planned(r, null, each, note));
                }
            }
        } else if (eb) { // METERED_PER_ROOM
            double rate = u.electricity().ratePerUnit();
            Map<Long, Reading> readings = readings(sql, pgId, period);
            Map<Long, List<Resident>> byRoom = new LinkedHashMap<>();
            for (Resident r : eligible) {
                byRoom.computeIfAbsent(r.roomId(), k -> new ArrayList<>()).add(r);
            }
            for (List<Resident> room : byRoom.values()) {
                Resident first = room.get(0);
                Reading reading = readings.get(first.roomId());
                if (reading == null) {
                    missing.add(first.roomLabel());
                    continue;
                }
                int units = reading.closing() - reading.opening();
                BigDecimal total = BigDecimal.valueOf(units).multiply(BigDecimal.valueOf(rate));
                int each = total.divide(BigDecimal.valueOf(room.size()), 0, RoundingMode.CEILING).intValueExact();
                String note = label + " " + month + ": " + units + " units × ₹" + rate(rate)
                        + (room.size() > 1 ? " ÷ " + room.size() + " (" + first.roomLabel() + ")" : " (" + first.roomLabel() + ")");
                for (Resident r : room) {
                    planned.add(new Planned(r, units, each, note));
                }
            }
        } else { // internet FIXED_PER_RESIDENT
            int each = u.internet().monthlyPerResident();
            for (Resident r : eligible) {
                planned.add(new Planned(r, null, each, label + " " + month + ": ₹" + each + " per resident"));
            }
        }

        Set<Long> billed = new HashSet<>(sql.query(
                "SELECT member_id FROM rent_dues WHERE pg_id = ? AND period = ? AND kind = ?",
                rs -> rs.getLong(1), pgId, period.toString(), kind));
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        String dueDate = dueDate(period, settings.rentDueDay());
        String now = deps.nowText();
        List<ChargeLine> lines = new ArrayList<>();
        int created = 0;
        long total = 0;
        for (Planned p : planned) {
            long memberId = p.resident().memberId();
            boolean already = billed.contains(memberId);
            lines.add(new ChargeLine(members.get(memberId), p.resident().roomLabel(), p.units(), p.amount(), already));
            if (already || p.amount() <= 0) {
                continue;
            }
            int n = dryRun ? 1 : sql.update(
                    "INSERT OR IGNORE INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, note, created_at)"
                            + " VALUES (?,?,?,?,?,?,?,?)",
                    pgId, memberId, period.toString(), kind, p.amount(), dueDate, p.note(), now);
            if (n > 0) {
                created += n;
                total += p.amount();
            }
        }
        return new GenerateRes(utility, period.toString(), mode, dryRun, lines, created, total, missing);
    }
}
