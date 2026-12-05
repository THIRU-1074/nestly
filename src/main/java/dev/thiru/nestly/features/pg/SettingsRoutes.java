package dev.thiru.nestly.features.pg;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.TxMode;
import java.util.List;
import java.util.regex.Pattern;

/** GET/PUT /api/pg/settings. */
public final class SettingsRoutes {
    private static final Pattern HEX = Pattern.compile("#[0-9A-Fa-f]{6}");
    private static final Pattern HHMM = Pattern.compile("([01]\\d|2[0-3]):[0-5]\\d");

    private final Deps deps;
    private final Pgs pgs;

    public SettingsRoutes(Deps deps, Pgs pgs) {
        this.deps = deps;
        this.pgs = pgs;
    }

    public void register(Router r) {
        r.get("/pg/settings", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(pgs.settings(deps.db(), ctx.pgId()));
        });
        r.put("/pg/settings", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            PgSettings in = Http.body(req, PgSettings.class);
            Http.Validation v = Http.Validation.start()
                    .notBlank("name", in.name())
                    .maxLen("name", in.name(), 80)
                    .matches("accent", in.accent(), HEX, "must be a colour like #0F766E")
                    .range("rentDueDay", in.rentDueDay(), 1, 28)
                    .range("mealCostPerPlate", in.mealCostPerPlate(), 0, 10_000)
                    .maxLen("houseRules", in.houseRules(), 4000)
                    .maxLen("address", in.address(), 300);
            if (in.mealCutoffs() != null) {
                in.mealCutoffs().forEach((meal, c) -> {
                    v.check(c != null && (c.dayOffset() == 0 || c.dayOffset() == -1), "mealCutoffs." + meal, "dayOffset must be 0 or -1");
                    v.check(c != null && c.time() != null && HHMM.matcher(c.time()).matches(), "mealCutoffs." + meal, "time must be HH:mm");
                });
            }
            validateUtilities(v, in.utilities());
            v.validate();
            PgSettings saved = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                PgSettings.Utilities stored = pgs.settings(sql, ctx.pgId()).utilities();
                PgSettings.Utilities next = mergeUtilities(stored, in.utilities());
                pgs.save(sql, ctx.pgId(), in.withUtilities(next));
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "SETTINGS_UPDATED", "");
                if (!next.equals(stored)) {
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "UTILITY_POLICY_UPDATED", describe(next));
                }
                return pgs.settings(sql, ctx.pgId());
            });
            res.json(saved);
        });
    }

    static final List<String> ELECTRICITY_MODES = List.of("INCLUDED", "METERED_PER_ROOM", "SPLIT_EQUAL");
    static final List<String> INTERNET_MODES = List.of("INCLUDED", "FIXED_PER_RESIDENT", "SPLIT_EQUAL");
    static final List<String> APPLIES_TO = List.of("ALL_ROOMS", "AC_ROOMS");

    /** A PUT without {@code utilities} (or without one half of it) keeps what is stored. */
    static PgSettings.Utilities mergeUtilities(PgSettings.Utilities stored, PgSettings.Utilities in) {
        if (in == null) {
            return stored;
        }
        return new PgSettings.Utilities(
                in.electricity() == null ? stored.electricity() : in.electricity(),
                in.internet() == null ? stored.internet() : in.internet()).normalized();
    }

    static void validateUtilities(Http.Validation v, PgSettings.Utilities u) {
        if (u == null) {
            return;
        }
        PgSettings.Electricity e = u.electricity();
        if (e != null) {
            v.check(e.mode() != null && ELECTRICITY_MODES.contains(e.mode()), "utilities.electricity.mode",
                    "must be INCLUDED, METERED_PER_ROOM or SPLIT_EQUAL");
            v.check(e.appliesTo() == null || APPLIES_TO.contains(e.appliesTo()), "utilities.electricity.appliesTo",
                    "must be ALL_ROOMS or AC_ROOMS");
            Double rate = e.ratePerUnit();
            boolean rateOk = rate == null
                    || (rate >= 0 && rate <= 100 && Math.abs(rate * 100 - Math.round(rate * 100)) < 1e-6);
            v.check(rateOk, "utilities.electricity.ratePerUnit", "must be between 0 and 100 rupees, at most 2 decimals");
            if ("METERED_PER_ROOM".equals(e.mode())) {
                v.check(rate != null && rate > 0, "utilities.electricity.ratePerUnit", "is required for metered billing");
            }
        }
        PgSettings.Internet i = u.internet();
        if (i != null) {
            v.check(i.mode() != null && INTERNET_MODES.contains(i.mode()), "utilities.internet.mode",
                    "must be INCLUDED, FIXED_PER_RESIDENT or SPLIT_EQUAL");
            Integer m = i.monthlyPerResident();
            v.check(m == null || (m >= 0 && m <= 100_000), "utilities.internet.monthlyPerResident", "must be between 0 and 100000");
            if ("FIXED_PER_RESIDENT".equals(i.mode())) {
                v.check(m != null && m > 0, "utilities.internet.monthlyPerResident", "is required for a fixed charge");
            }
        }
    }

    static String describe(PgSettings.Utilities u) {
        PgSettings.Electricity e = u.electricity();
        PgSettings.Internet i = u.internet();
        return "electricity " + e.mode()
                + ("METERED_PER_ROOM".equals(e.mode()) ? " Rs " + e.ratePerUnit() + "/unit" : "")
                + ("INCLUDED".equals(e.mode()) ? "" : " " + e.appliesTo())
                + "; internet " + i.mode()
                + ("FIXED_PER_RESIDENT".equals(i.mode()) ? " Rs " + i.monthlyPerResident() : "");
    }
}
