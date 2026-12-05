package dev.thiru.nestly.seed;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.keys.Keys;
import dev.thiru.nestly.features.pg.PgSettings;
import dev.thiru.nestly.features.pg.Pgs;
import in.jolt.auth.PasswordHasher;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.lang.System.Logger.Level;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Seeds two demo PGs into an empty database (the free Render disk resets on every deploy, so the
 * demo is always fresh). Two PGs make tenant isolation visible: SRV members never see GRN data.
 * All demo accounts use {@link #PASSWORD}; device binding is real, so the first browser to sign in
 * claims each account. Encryption is real too ({@link DemoCrypto}): every member has a key wrapped
 * with the demo password, each PG has a key granted to its owner (and SRV's manager) with a fixed
 * demo recovery code, and PII, proof files and the demo DM are stored as ciphertext.
 */
public final class DemoSeed {
    public static final String PASSWORD = "nestly-demo";
    private static final System.Logger LOG = System.getLogger("nestly");

    private final Deps deps;
    private final Pgs pgs;
    private final Keys keys;
    private DemoCrypto crypto;

    public DemoSeed(Deps deps, Pgs pgs, Keys keys) {
        this.deps = deps;
        this.pgs = pgs;
        this.keys = keys;
    }

    public void seedIfEmpty() {
        int count = deps.db().queryOne("SELECT COUNT(*) FROM pgs", rs -> rs.getInt(1)).orElse(0);
        if (count > 0) {
            return;
        }
        String hash = PasswordHasher.hash(PASSWORD);
        crypto = new DemoCrypto(deps, keys);
        deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
            long srv = pg(sql, "SRV", "Sunrise Residency", "#0F766E", "Chennai",
                    "12, 3rd Cross St, Thoraipakkam, OMR, Chennai", "sunrisepg@okaxis", "SunriseNest-5G", "stay@sunrise");
            crypto.newPg(srv);
            Map<String, Long> m = new LinkedHashMap<>();
            m.put("owner", member(sql, srv, "Ramesh Kumar", "Ramesh", "PG_OWNER", hash, 0, "9840000001"));
            m.put("manager", member(sql, srv, "Priya Natarajan", "Priya", "PG_MANAGER", hash, 0, "9840000002"));
            m.put("kitchen", member(sql, srv, "Murugan S", "Murugan", "KITCHEN_STAFF", hash, 0, "9840000003"));
            String[][] residents = {
                {"Arjun Ravi", "Arjun", "9840000011"},
                {"Karthik Subramanian", "Karthik", "9840000012"},
                {"Vikram Iyer", "Vicky", "9840000013"},
                {"Naveen Raj", "Naveen", "9840000014"},
                {"Sanjay Menon", "Sanju", "9840000015"},
                {"Harish Babu", "Harish", "9840000016"},
            };
            int i = 0;
            for (String[] r : residents) {
                m.put("r" + (++i), member(sql, srv, r[0], r[1], "RESIDENT", hash, 8500, r[2]));
            }
            long a101 = room(sql, srv, "A-101", 1, "AC", 2, 9500);
            long a102 = room(sql, srv, "A-102", 1, "NON_AC", 3, 7500);
            long b201 = room(sql, srv, "B-201", 2, "AC", 2, 9500);
            room(sql, srv, "B-202", 2, "NON_AC", 3, 7000);
            allot(sql, srv, m.get("r1"), a101);
            allot(sql, srv, m.get("r2"), a101);
            allot(sql, srv, m.get("r3"), a102);
            allot(sql, srv, m.get("r4"), a102);
            allot(sql, srv, m.get("r5"), b201);
            allot(sql, srv, m.get("r6"), a102);
            // The owner holds the PG key; the manager gets a grant, as an owner's browser would give.
            crypto.finishPg(sql, srv, m.get("owner"), DemoCrypto.SRV_RECOVERY);
            crypto.grant(sql, srv, m.get("manager"), m.get("owner"));
            DemoA.seed(sql, deps, srv, m, crypto);
            DemoB.seed(sql, deps, srv, m, crypto);

            long grn = pg(sql, "GRN", "Green Nest Women's PG", "#7C3AED", "Chennai",
                    "4, Lake View Rd, Velachery, Chennai", "greennest@oksbi", "GreenNest", "green@123");
            crypto.newPg(grn);
            Map<String, Long> g = new LinkedHashMap<>();
            g.put("owner", member(sql, grn, "Lakshmi Devi", "Lakshmi", "PG_OWNER", hash, 0, "9840000101"));
            g.put("r1", member(sql, grn, "Divya Shankar", "Divya", "RESIDENT", hash, 8000, "9840000111"));
            g.put("r2", member(sql, grn, "Meera Krishnan", "Meera", "RESIDENT", hash, 8000, "9840000112"));
            long g1 = room(sql, grn, "G-1", 0, "AC", 2, 8000);
            allot(sql, grn, g.get("r1"), g1);
            allot(sql, grn, g.get("r2"), g1);
            crypto.finishPg(sql, grn, g.get("owner"), DemoCrypto.GRN_RECOVERY);
            DemoC.seed(sql, deps, pgs, srv, m, grn, g, crypto);
            return null;
        });
        crypto = null;
        LOG.log(Level.INFO, "Demo data seeded: SRV-0001..SRV-0009 and GRN-0001..GRN-0003 (demo password and demo"
                + " recovery codes are documented in DemoSeed / DemoCrypto; PII, files and DMs are end-to-end encrypted)");
    }

    private long pg(Sql sql, String code, String name, String accent, String city, String address, String upi, String wifi, String wifiPw) {
        PgSettings s = new PgSettings(name, accent, city, address, upi, 5, PgSettings.defaultCutoffs(), 70, wifi, wifiPw,
                "22:30-06:30",
                "1. Gate closes at 11:30 PM.\n2. Mark meals before the cut-off to avoid food waste.\n3. Visitors only in the lobby.",
                PgSettings.Utilities.defaults());
        long id = sql.insert(
                        "INSERT INTO pgs (code, name, accent, city, settings, created_at) VALUES (?,?,?,?,?,?)",
                        code, name, accent, city, deps.toJson(s), deps.nowText())
                .orElseThrow();
        pgs.bootstrap(sql, id);
        return id;
    }

    private long member(Sql sql, long pgId, String full, String display, String role, String hash, int rent, String phone) {
        String code = pgs.nextMemberCode(sql, pgId);
        long id = sql.insert(
                        "INSERT INTO members (pg_id, member_code, full_name, display_name, role, status, password_hash, monthly_rent, joined_on, created_at)"
                                + " VALUES (?,?,?,?,?,'ACTIVE',?,?,?,?)",
                        pgId, code, full, display, role, hash, rent, deps.today().minusMonths(3).toString(), deps.nowText())
                .orElseThrow();
        crypto.memberKey(sql, pgId, id, PASSWORD);
        crypto.pii(sql, pgId, id, "+91 " + phone, display.toLowerCase() + "@example.com", "Home town address of " + full,
                "Parent: +91 98" + phone.substring(2), "Aadhaar", "XXXX-XXXX-" + phone.substring(6));
        return id;
    }

    private long room(Sql sql, long pgId, String label, int floor, String kind, int cap, int rent) {
        return sql.insert(
                        "INSERT INTO rooms (pg_id, label, floor, kind, capacity, rent_per_bed) VALUES (?,?,?,?,?,?)",
                        pgId, label, floor, kind, cap, rent)
                .orElseThrow();
    }

    private void allot(Sql sql, long pgId, long memberId, long roomId) {
        sql.update(
                "INSERT INTO allotments (pg_id, member_id, room_id, from_date) VALUES (?,?,?,?)",
                pgId, memberId, roomId, deps.today().minusMonths(3).toString());
    }
}
