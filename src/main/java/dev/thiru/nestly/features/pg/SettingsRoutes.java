package dev.thiru.nestly.features.pg;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.TxMode;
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
            v.validate();
            PgSettings saved = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                pgs.save(sql, ctx.pgId(), in);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "SETTINGS_UPDATED", "");
                return pgs.settings(sql, ctx.pgId());
            });
            res.json(saved);
        });
    }
}
