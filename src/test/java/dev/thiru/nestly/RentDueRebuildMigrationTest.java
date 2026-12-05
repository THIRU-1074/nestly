package dev.thiru.nestly;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import in.jolt.db.Db;
import in.jolt.db.DbException;
import in.jolt.db.Migrations;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * V41 rebuilds rent_dues to widen its kind CHECK. On a database that already has dues and payments
 * pointing at them, every row and id must survive and the payments' foreign keys must still hold.
 */
class RentDueRebuildMigrationTest {

    private static void copy(String name, Path dir) throws IOException {
        try (InputStream in = RentDueRebuildMigrationTest.class.getResourceAsStream("/db/migrations/" + name)) {
            Files.copy(in, dir.resolve(name));
        }
    }

    @Test
    void rebuildKeepsDuesPaymentsAndForeignKeys() throws IOException {
        Path tmp = Files.createTempDirectory("nestly-mig");
        Path migrations = Files.createDirectories(tmp.resolve("migrations"));
        for (String f : List.of("V1__schema.sql", "V10__meal_snapshot_source.sql", "V30__refresh_tokens.sql",
                "V31__device_activated_at.sql")) {
            copy(f, migrations);
        }
        String url = Main.withPragmas("jdbc:sqlite:" + tmp.resolve("m.db").toString().replace('\\', '/'));
        try (Db db = Db.open(url, 2, Duration.ofSeconds(5))) {
            Migrations.run(db, migrations);
            String now = "2026-12-01T00:00:00Z";
            db.update("INSERT INTO pgs (id, code, name, created_at) VALUES (1, 'TST', 'Test PG', ?)", now);
            db.update("INSERT INTO members (id, pg_id, member_code, full_name, display_name, role, status, created_at)"
                    + " VALUES (7, 1, 'TST-0001', 'A', 'A', 'RESIDENT', 'ACTIVE', ?)", now);
            db.update("INSERT INTO files (id, pg_id, uploaded_by, content_type, size, data, created_at) VALUES (3, 1, 7, 'image/png', 1, X'00', ?)", now);
            db.update("INSERT INTO rent_dues (id, pg_id, member_id, period, kind, amount, due_date, note, created_at)"
                    + " VALUES (40, 1, 7, '2026-11', 'RENT', 8000, '2026-11-05', 'Rent', ?)", now);
            db.update("INSERT INTO rent_dues (id, pg_id, member_id, period, kind, amount, due_date, note, created_at)"
                    + " VALUES (41, 1, 7, '2026-11', 'EXTRA', 300, '2026-11-05', 'Guest', ?)", now);
            db.update("INSERT INTO rent_payments (pg_id, due_id, member_id, amount, method, utr, paid_on, proof_file_id, status, created_at)"
                    + " VALUES (1, 41, 7, 300, 'CASH', '', '2026-11-04', 3, 'APPROVED', ?)", now);

            for (String f : List.of("V40__room_tags.sql", "V41__rent_due_utility_kinds.sql", "V42__utilities_bills_expenses.sql",
                    "V43__inventory.sql")) {
                copy(f, migrations);
            }
            assertEquals(4, Migrations.run(db, migrations).size());

            assertEquals(List.of("40:RENT:8000", "41:EXTRA:300"), db.query(
                    "SELECT id, kind, amount FROM rent_dues ORDER BY id", rs -> rs.getLong(1) + ":" + rs.getString(2) + ":" + rs.getInt(3)));
            assertEquals(41L, db.queryOne("SELECT due_id FROM rent_payments", rs -> rs.getLong(1)).orElseThrow());
            assertTrue(db.query("PRAGMA foreign_key_check", rs -> rs.getString(1)).isEmpty());
            // rent_payments still references the (rebuilt) rent_dues table.
            assertTrue(db.queryOne("SELECT sql FROM sqlite_master WHERE name = 'rent_payments'", rs -> rs.getString(1))
                    .orElseThrow().contains("REFERENCES rent_dues(id)"));

            // New kinds are allowed; unknown ones are not; one EB per member and period; the RENT index survived.
            db.update("INSERT INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, created_at) VALUES (1, 7, '2026-11', 'EB', 378, '2026-12-05', ?)", now);
            db.update("INSERT INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, created_at) VALUES (1, 7, '2026-11', 'INTERNET', 300, '2026-12-05', ?)", now);
            assertThrows(DbException.class, () -> db.update(
                    "INSERT INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, created_at) VALUES (1, 7, '2026-11', 'EB', 1, '2026-12-05', ?)", now));
            assertThrows(DbException.class, () -> db.update(
                    "INSERT INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, created_at) VALUES (1, 7, '2026-11', 'RENT', 1, '2026-12-05', ?)", now));
            assertThrows(DbException.class, () -> db.update(
                    "INSERT INTO rent_dues (pg_id, member_id, period, kind, amount, due_date, created_at) VALUES (1, 7, '2026-11', 'WATER', 1, '2026-12-05', ?)", now));
            // AUTOINCREMENT continues after the copied ids.
            assertTrue(db.queryOne("SELECT MAX(id) FROM rent_dues", rs -> rs.getLong(1)).orElseThrow() > 41);
        } finally {
            try (var files = Files.walk(tmp)) {
                files.sorted(java.util.Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
            }
        }
    }
}
