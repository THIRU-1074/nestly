package dev.thiru.nestly.features.pg;

import java.util.LinkedHashMap;
import java.util.Map;

/** Mirrors PgSettings in web/src/api/types.ts. */
public record PgSettings(
        String name,
        String accent,
        String city,
        String address,
        String upiId,
        int rentDueDay,
        Map<String, MealCutoff> mealCutoffs,
        int mealCostPerPlate,
        String wifiName,
        String wifiPassword,
        String quietHours,
        String houseRules) {

    /** A meal on date D locks at (D + dayOffset) at {@code time} (HH:mm, PG local time). */
    public record MealCutoff(int dayOffset, String time) {}

    public static Map<String, MealCutoff> defaultCutoffs() {
        Map<String, MealCutoff> m = new LinkedHashMap<>();
        m.put("BREAKFAST", new MealCutoff(-1, "22:00"));
        m.put("LUNCH", new MealCutoff(0, "09:30"));
        m.put("DINNER", new MealCutoff(0, "16:00"));
        return m;
    }

    public static PgSettings defaults(String name, String accent, String city) {
        return new PgSettings(
                name, accent, city, "", "", 5, defaultCutoffs(), 60, "", "", "22:00-07:00", "");
    }

    /** Fills nulls from defaults so older rows and partial PUTs stay valid. */
    public PgSettings normalized() {
        PgSettings d = defaults(name, accent, city);
        Map<String, MealCutoff> cut = new LinkedHashMap<>(defaultCutoffs());
        if (mealCutoffs != null) {
            mealCutoffs.forEach((k, v) -> {
                if (v != null && cut.containsKey(k)) {
                    cut.put(k, v);
                }
            });
        }
        return new PgSettings(
                name,
                accent == null ? "#0F766E" : accent,
                city == null ? "" : city,
                address == null ? d.address() : address,
                upiId == null ? "" : upiId,
                rentDueDay <= 0 ? d.rentDueDay() : rentDueDay,
                cut,
                mealCostPerPlate <= 0 ? d.mealCostPerPlate() : mealCostPerPlate,
                wifiName == null ? "" : wifiName,
                wifiPassword == null ? "" : wifiPassword,
                quietHours == null ? d.quietHours() : quietHours,
                houseRules == null ? "" : houseRules);
    }
}
