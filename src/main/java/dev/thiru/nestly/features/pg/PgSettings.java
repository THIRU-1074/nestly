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
        String houseRules,
        Utilities utilities) {

    /** A meal on date D locks at (D + dayOffset) at {@code time} (HH:mm, PG local time). */
    public record MealCutoff(int dayOffset, String time) {}

    /** Who pays electricity (EB) and internet. Mirrors UtilityPolicy in types.ts. */
    public record Utilities(Electricity electricity, Internet internet) {
        public static Utilities defaults() {
            return new Utilities(Electricity.defaults(), Internet.defaults());
        }

        /** Fills missing parts from defaults. */
        public Utilities normalized() {
            return new Utilities(
                    electricity == null ? Electricity.defaults() : electricity.normalized(),
                    internet == null ? Internet.defaults() : internet.normalized());
        }
    }

    /**
     * @param mode INCLUDED (owner pays) | METERED_PER_ROOM | SPLIT_EQUAL
     * @param ratePerUnit rupees per kWh (up to 2 decimals), used by METERED_PER_ROOM
     * @param appliesTo ALL_ROOMS | AC_ROOMS: whose residents are charged
     */
    public record Electricity(String mode, Double ratePerUnit, String appliesTo) {
        public static Electricity defaults() {
            return new Electricity("INCLUDED", 0.0, "ALL_ROOMS");
        }

        Electricity normalized() {
            return new Electricity(
                    mode == null ? "INCLUDED" : mode,
                    ratePerUnit == null ? 0.0 : ratePerUnit,
                    appliesTo == null ? "ALL_ROOMS" : appliesTo);
        }
    }

    /**
     * @param mode INCLUDED (owner pays) | FIXED_PER_RESIDENT | SPLIT_EQUAL
     * @param monthlyPerResident rupees, used by FIXED_PER_RESIDENT
     */
    public record Internet(String mode, Integer monthlyPerResident) {
        public static Internet defaults() {
            return new Internet("INCLUDED", 0);
        }

        Internet normalized() {
            return new Internet(mode == null ? "INCLUDED" : mode, monthlyPerResident == null ? 0 : monthlyPerResident);
        }
    }

    public static Map<String, MealCutoff> defaultCutoffs() {
        Map<String, MealCutoff> m = new LinkedHashMap<>();
        m.put("BREAKFAST", new MealCutoff(-1, "22:00"));
        m.put("LUNCH", new MealCutoff(0, "09:30"));
        m.put("DINNER", new MealCutoff(0, "16:00"));
        return m;
    }

    public static PgSettings defaults(String name, String accent, String city) {
        return new PgSettings(
                name, accent, city, "", "", 5, defaultCutoffs(), 60, "", "", "22:00-07:00", "", Utilities.defaults());
    }

    /** A copy with other utility policies. */
    public PgSettings withUtilities(Utilities u) {
        return new PgSettings(name, accent, city, address, upiId, rentDueDay, mealCutoffs, mealCostPerPlate, wifiName,
                wifiPassword, quietHours, houseRules, u);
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
                houseRules == null ? "" : houseRules,
                utilities == null ? Utilities.defaults() : utilities.normalized());
    }
}
