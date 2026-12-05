package dev.thiru.nestly.features.utilities;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.pg.PgSettings;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.TxMode;
import java.time.YearMonth;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** /api/manage/utilities/** (owner/manager): meter readings and EB / internet charge generation. */
public final class UtilityRoutes {
    static final Pattern PERIOD = Pattern.compile("\\d{4}-(0[1-9]|1[0-2])");
    static final int MAX_KWH = 10_000_000;
    static final int MAX_BILL = 10_000_000;

    public record ReadingIn(Long roomId, Integer opening, Integer closing) {}

    public record ReadingsReq(String period, List<ReadingIn> readings) {}

    public record GenerateReq(String period, Integer totalBill, Boolean dryRun) {}

    private final Deps deps;
    private final Pgs pgs;
    private final Utilities utilities;

    public UtilityRoutes(Deps deps, Pgs pgs, Utilities utilities) {
        this.deps = deps;
        this.pgs = pgs;
        this.utilities = utilities;
    }

    static YearMonth period(String v, YearMonth fallback) {
        if (v == null || v.isBlank()) {
            if (fallback != null) {
                return fallback;
            }
        }
        Http.Validation.start().matches("period", v, PERIOD, "must be YYYY-MM").validate();
        return YearMonth.parse(v);
    }

    public void register(Router r) {
        r.get("/manage/utilities/meter-readings", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            YearMonth period = period(req.query("period"), YearMonth.from(deps.today()).minusMonths(1));
            PgSettings.Electricity policy = pgs.settings(deps.db(), ctx.pgId()).utilities().electricity();
            res.json(utilities.meterRows(deps.db(), ctx.pgId(), period, policy));
        });

        r.put("/manage/utilities/meter-readings", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            ReadingsReq in = Http.body(req, ReadingsReq.class);
            YearMonth period = period(in.period(), null);
            List<ReadingIn> list = in.readings() == null ? List.of() : in.readings();
            Http.Validation v = Http.Validation.start()
                    .check(!list.isEmpty(), "readings", "add at least one reading")
                    .check(list.size() <= 500, "readings", "at most 500 readings");
            Set<Long> seen = new HashSet<>();
            for (int i = 0; i < list.size(); i++) {
                ReadingIn x = list.get(i);
                String f = "readings[" + i + "]";
                if (x == null) {
                    v.check(false, f, "is required");
                    continue;
                }
                v.check(x.roomId() != null, f + ".roomId", "is required");
                v.check(x.roomId() == null || seen.add(x.roomId()), f + ".roomId", "appears twice");
                v.check(x.closing() != null && x.closing() >= 0 && x.closing() <= MAX_KWH, f + ".closing",
                        "must be between 0 and " + MAX_KWH);
                v.check(x.opening() == null || (x.opening() >= 0 && x.opening() <= MAX_KWH), f + ".opening",
                        "must be between 0 and " + MAX_KWH);
                v.check(x.opening() == null || x.closing() == null || x.closing() >= x.opening(), f + ".closing",
                        "must not be below the opening reading");
            }
            v.validate();
            List<Utilities.MeterRow> out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Http.Validation later = Http.Validation.start();
                for (int i = 0; i < list.size(); i++) {
                    ReadingIn x = list.get(i);
                    boolean exists = sql.queryOne("SELECT 1 FROM rooms WHERE id = ? AND pg_id = ?", rs -> true, x.roomId(), ctx.pgId())
                            .orElse(false);
                    if (!exists) {
                        throw ApiError.notFound("Room");
                    }
                    Integer opening = x.opening() != null ? x.opening()
                            : utilities.previousClosing(sql, ctx.pgId(), x.roomId(), period);
                    String f = "readings[" + i + "]";
                    later.check(opening != null, f + ".opening", "is required (no reading for the previous month)");
                    later.check(opening == null || x.closing() >= opening, f + ".closing", "must not be below the opening reading");
                    if (opening != null && x.closing() >= opening) {
                        utilities.upsertReading(sql, ctx.pgId(), ctx.memberId(), x.roomId(), period, opening, x.closing());
                    }
                }
                later.validate(); // rolls the whole batch back
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "METER_READINGS_SAVED", period + ": " + list.size() + " rooms");
                return utilities.meterRows(sql, ctx.pgId(), period, pgs.settings(sql, ctx.pgId()).utilities().electricity());
            });
            res.json(out);
        });

        r.post("/manage/utilities/:utility/generate", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            String utility = req.param("utility");
            if (!"electricity".equals(utility) && !"internet".equals(utility)) {
                throw ApiError.notFound("Utility");
            }
            GenerateReq in = Http.body(req, GenerateReq.class);
            YearMonth period = period(in.period(), null);
            Http.Validation.start()
                    .check(in.totalBill() == null || (in.totalBill() >= 0 && in.totalBill() <= MAX_BILL), "totalBill",
                            "must be between 1 and " + MAX_BILL)
                    .validate();
            boolean dryRun = Boolean.TRUE.equals(in.dryRun());
            Utilities.GenerateRes out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Utilities.GenerateRes g = utilities.generate(sql, ctx.pgId(), utility, period, in.totalBill(), dryRun,
                        pgs.settings(sql, ctx.pgId()));
                if (!dryRun) {
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "UTILITY_CHARGES_GENERATED",
                            utility + " " + period + " (" + g.mode() + (in.totalBill() == null ? "" : ", bill Rs " + in.totalBill())
                                    + "): " + g.created() + " dues, Rs " + g.totalCharged());
                }
                return g;
            });
            res.json(out);
        });
    }
}
