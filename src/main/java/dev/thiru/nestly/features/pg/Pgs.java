package dev.thiru.nestly.features.pg;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.ApiError;
import in.jolt.db.Sql;
import java.util.Optional;

/** PG (tenant) records: branding, settings JSON and first-time bootstrap. */
public final class Pgs {

    /** Mirrors PgBrand in types.ts. */
    public record PgBrand(long id, String name, String code, String accent, String city) {}

    private final Deps deps;

    public Pgs(Deps deps) {
        this.deps = deps;
    }

    public Optional<PgBrand> brand(Sql sql, long pgId) {
        return sql.queryOne(
                "SELECT id, name, code, accent, city FROM pgs WHERE id = ?",
                rs -> new PgBrand(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5)),
                pgId);
    }

    public PgSettings settings(Sql sql, long pgId) {
        record Row(String name, String accent, String city, String json) {}
        Row r = sql.queryOne(
                        "SELECT name, accent, city, settings FROM pgs WHERE id = ?",
                        rs -> new Row(rs.getString(1), rs.getString(2), rs.getString(3), rs.getString(4)),
                        pgId)
                .orElseThrow(() -> ApiError.notFound("PG"));
        PgSettings stored;
        try {
            stored = deps.fromJson(r.json() == null || r.json().isBlank() ? "{}" : r.json(), PgSettings.class);
        } catch (RuntimeException e) {
            stored = PgSettings.defaults(r.name(), r.accent(), r.city());
        }
        return new PgSettings(
                        r.name(), r.accent(), r.city(), stored.address(), stored.upiId(), stored.rentDueDay(),
                        stored.mealCutoffs(), stored.mealCostPerPlate(), stored.wifiName(), stored.wifiPassword(),
                        stored.quietHours(), stored.houseRules(), stored.utilities())
                .normalized();
    }

    public void save(Sql sql, long pgId, PgSettings s) {
        PgSettings n = s.normalized();
        sql.update(
                "UPDATE pgs SET name = ?, accent = ?, city = ?, settings = ? WHERE id = ?",
                n.name(), n.accent(), n.city(), deps.toJson(n), pgId);
    }

    /**
     * Gives a new PG what every PG needs on day one: the two shared chat channels, a few hub
     * resources and a default weekly menu, so the app is useful before the owner configures it.
     */
    public void bootstrap(Sql sql, long pgId) {
        String now = deps.nowText();
        sql.update("INSERT INTO chat_channels (pg_id, kind, created_at) VALUES (?, 'GENERAL', ?)", pgId, now);
        sql.update("INSERT INTO chat_channels (pg_id, kind, created_at) VALUES (?, 'ANNOUNCEMENTS', ?)", pgId, now);
        Object[][] resources = {
            {"WORKSPACE", "Desk 1", "DESK", 1, "Window desk with power socket"},
            {"WORKSPACE", "Desk 2", "DESK", 1, "Quiet corner desk"},
            {"WORKSPACE", "Meeting room", "MEETING_ROOM", 4, "For calls; please keep it short"},
            {"PLAY", "Carrom board", "BOARD_GAME", 4, ""},
            {"PLAY", "Table tennis", "SPORT", 4, ""},
            {"PLAY", "Chess", "BOARD_GAME", 2, ""},
        };
        for (Object[] r : resources) {
            sql.update(
                    "INSERT INTO hub_resources (pg_id, hub, name, kind, capacity, description) VALUES (?,?,?,?,?,?)",
                    pgId, r[0], r[1], r[2], r[3], r[4]);
        }
        String[][] menu = {
            {"MON", "Idli, sambar, chutney", "Rice, sambar, poriyal, curd", "Chapati, kurma"},
            {"TUE", "Pongal, vada", "Rice, rasam, kootu, curd", "Dosa, chutney"},
            {"WED", "Upma, chutney", "Veg biryani, raita", "Chapati, dal fry"},
            {"THU", "Poori, masala", "Rice, sambar, poriyal, curd", "Idiyappam, kurma"},
            {"FRI", "Dosa, sambar", "Lemon rice, curd rice, chips", "Parotta, salna"},
            {"SAT", "Bread, omelette / jam", "Rice, kara kuzhambu, curd", "Fried rice, gobi"},
            {"SUN", "Aloo paratha, curd", "Chicken / paneer biryani", "Light dinner: dosa"},
        };
        for (String[] d : menu) {
            sql.update("INSERT INTO menu_default (pg_id, day, meal, dishes) VALUES (?,?,?,?)", pgId, d[0], "BREAKFAST", d[1]);
            sql.update("INSERT INTO menu_default (pg_id, day, meal, dishes) VALUES (?,?,?,?)", pgId, d[0], "LUNCH", d[2]);
            sql.update("INSERT INTO menu_default (pg_id, day, meal, dishes) VALUES (?,?,?,?)", pgId, d[0], "DINNER", d[3]);
        }
    }

    /** Next member code for the PG, e.g. SRV-0042. Call inside an IMMEDIATE transaction. */
    public String nextMemberCode(Sql sql, long pgId) {
        sql.update("UPDATE pgs SET member_seq = member_seq + 1 WHERE id = ?", pgId);
        record Row(String code, int seq) {}
        Row r = sql.queryOne(
                        "SELECT code, member_seq FROM pgs WHERE id = ?",
                        rs -> new Row(rs.getString(1), rs.getInt(2)),
                        pgId)
                .orElseThrow();
        return r.code() + "-" + String.format("%04d", r.seq());
    }
}
