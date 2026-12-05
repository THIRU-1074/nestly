package dev.thiru.nestly.seed;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.chat.Chat;
import dev.thiru.nestly.features.tournaments.Tournaments;
import in.jolt.db.Sql;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Map;
import java.util.Random;

/**
 * Lane B demo data (hub bookings, a tournament, chat messages) for the Sunrise Residency demo PG.
 * Keys of {@code members}: owner, manager, kitchen, r1..r6 (residents, rooms already allotted).
 * Chat channels and hub resources already exist (Pgs.bootstrap). Everything is relative to
 * {@code deps.today()} / {@code deps.now()} so the demo always looks current.
 */
final class DemoB {
    private DemoB() {}

    static void seed(Sql sql, Deps deps, long pgId, Map<String, Long> members, DemoCrypto crypto) {
        bookings(sql, deps, pgId, members);
        tournaments(sql, deps, pgId, members);
        chat(sql, deps, pgId, members, crypto);
    }

    // ------------------------------------------------------------------ hubs

    private static void bookings(Sql sql, Deps deps, long pgId, Map<String, Long> m) {
        LocalDate today = deps.today();
        LocalDate tomorrow = today.plusDays(1);
        book(sql, deps, pgId, "Desk 1", m.get("r1"), today, "09:00", "13:00", "Sprint planning, headphones on");
        book(sql, deps, pgId, "Meeting room", m.get("manager"), today, "15:00", "16:00", "Vendor call");
        book(sql, deps, pgId, "Carrom board", m.get("r2"), today, "19:00", "20:00", "Doubles practice");
        book(sql, deps, pgId, "Table tennis", m.get("r3"), today, "20:00", "21:00", "");
        book(sql, deps, pgId, "Desk 2", m.get("r4"), tomorrow, "10:00", "12:00", "Interview prep");
        book(sql, deps, pgId, "Meeting room", m.get("r5"), tomorrow, "11:00", "12:00", "Client demo");
        book(sql, deps, pgId, "Chess", m.get("r6"), tomorrow, "21:00", "22:00", "Rematch with Arjun");
    }

    private static void book(Sql sql, Deps deps, long pgId, String resource, long memberId, LocalDate date,
            String start, String end, String note) {
        long resourceId = sql.queryOne(
                        "SELECT id FROM hub_resources WHERE pg_id = ? AND name = ?", rs -> rs.getLong(1), pgId, resource)
                .orElseThrow();
        sql.update(
                "INSERT INTO hub_bookings (pg_id, resource_id, member_id, date, start_time, end_time, note, created_at)"
                        + " VALUES (?,?,?,?,?,?,?,?)",
                pgId, resourceId, memberId, date.toString(), start, end, note, deps.nowText());
    }

    // ------------------------------------------------------------------ tournaments

    private static void tournaments(Sql sql, Deps deps, long pgId, Map<String, Long> m) {
        Instant now = deps.now();
        Tournaments service = new Tournaments(deps, new Random(2026));

        long fifa = tournament(sql, pgId, "Weekend FIFA Cup", "FIFA 26",
                "1v1 on the common-room PS5. 6-minute halves, no extra time.", 8,
                now.plus(Duration.ofDays(2)), now.plus(Duration.ofDays(3)), m.get("r2"), now.minus(Duration.ofDays(1)));
        register(sql, fifa, m.get("r2"), now.minus(Duration.ofHours(20)));
        register(sql, fifa, m.get("r1"), now.minus(Duration.ofHours(12)));
        register(sql, fifa, m.get("r3"), now.minus(Duration.ofHours(3)));

        long carrom = tournament(sql, pgId, "Diwali Carrom Championship", "Carrom",
                "Singles, best of three boards. Winner gets the Sunrise trophy.", 8,
                now.minus(Duration.ofDays(10)), now.minus(Duration.ofDays(9)), m.get("manager"), now.minus(Duration.ofDays(14)));
        String[] players = {"r1", "r2", "r3", "r4", "r5", "r6"};
        for (int i = 0; i < players.length; i++) {
            register(sql, carrom, m.get(players[i]), now.minus(Duration.ofDays(13)).plus(Duration.ofHours(i)));
        }
        service.start(sql, service.row(sql, pgId, carrom));
        // Play every match out: Vicky (r3) takes the title, otherwise the earlier-registered player wins.
        long champion = m.get("r3");
        String[] scores = {"2-1", "2-0", "2-1", "2-0", "2-1"};
        int played = 0;
        int rounds = service.row(sql, pgId, carrom).rounds();
        for (int round = 1; round <= rounds; round++) {
            final int r = round;
            var open = sql.query(
                    "SELECT id, p1_id, p2_id FROM tournament_matches WHERE tournament_id = ? AND round = ?"
                            + " AND winner_id IS NULL AND p1_id IS NOT NULL AND p2_id IS NOT NULL ORDER BY slot",
                    rs -> new long[] {rs.getLong(1), rs.getLong(2), rs.getLong(3)}, carrom, r);
            for (long[] match : open) {
                long winner = match[1] == champion || match[2] == champion ? champion : Math.min(match[1], match[2]);
                service.recordResult(sql, service.row(sql, pgId, carrom), match[0], winner, scores[played++ % scores.length]);
            }
        }
    }

    private static long tournament(Sql sql, long pgId, String name, String game, String description, int max,
            Instant closes, Instant starts, long createdBy, Instant createdAt) {
        return sql.insert(
                        "INSERT INTO tournaments (pg_id, name, game, description, status, max_players, registration_closes_at,"
                                + " starts_at, created_by, created_at) VALUES (?,?,?,?,'REGISTRATION',?,?,?,?,?)",
                        pgId, name, game, description, max, closes.toString(), starts.toString(), createdBy, createdAt.toString())
                .orElseThrow();
    }

    private static void register(Sql sql, long tournamentId, long memberId, Instant at) {
        sql.update("INSERT INTO tournament_players (tournament_id, member_id, registered_at) VALUES (?,?,?)",
                tournamentId, memberId, at.toString());
    }

    // ------------------------------------------------------------------ chat

    private static void chat(Sql sql, Deps deps, long pgId, Map<String, Long> m, DemoCrypto crypto) {
        Instant now = deps.now();
        long general = channel(sql, pgId, "GENERAL");
        long announcements = channel(sql, pgId, "ANNOUNCEMENTS");

        message(sql, pgId, announcements, m.get("manager"), now.minus(Duration.ofDays(2)),
                "Water tank cleaning on Saturday 10 AM to 1 PM. Please store water the night before.");
        message(sql, pgId, announcements, m.get("manager"), now.minus(Duration.ofHours(6)),
                "Diwali dinner this Sunday at 8 PM on the terrace. Mark your meal as IN by Saturday!");

        Object[][] general8 = {
            {"r1", 300, "Anyone up for table tennis after dinner?"},
            {"r3", 290, "I'm in. 9 PM?"},
            {"r2", 285, "Count me in too, I booked the carrom board till 8 anyway"},
            {"r4", 200, "Has anyone seen a blue umbrella near the shoe rack?"},
            {"r6", 190, "It's in the lobby, Murugan anna kept it there"},
            {"r5", 95, "WiFi is slow on the second floor today, anyone else?"},
            {"manager", 80, "Router is being replaced this evening, should be fine by 7 PM."},
            {"r1", 20, "Thanks Priya! Also, who's joining the FIFA cup this weekend?"},
        };
        for (Object[] row : general8) {
            message(sql, pgId, general, m.get((String) row[0]), now.minus(Duration.ofMinutes((Integer) row[1])), (String) row[2]);
        }

        long r1 = m.get("r1");
        long r2 = m.get("r2");
        long dm = sql.insert(
                        "INSERT INTO chat_channels (pg_id, kind, dm_key, created_at) VALUES (?, 'DM', ?, ?)",
                        pgId, Chat.dmKey(r1, r2), now.minus(Duration.ofHours(3)).toString())
                .orElseThrow();
        sql.update("INSERT INTO chat_members (channel_id, member_id) VALUES (?,?)", dm, r1);
        sql.update("INSERT INTO chat_members (channel_id, member_id) VALUES (?,?)", dm, r2);
        // DMs are end-to-end encrypted with a channel key wrapped to both residents.
        byte[] key = crypto.dmKey(sql, dm, r1, r2);
        message(sql, pgId, dm, r1, now.minus(Duration.ofMinutes(170)), crypto.dmBody(key, "Bro, can you lend me your HDMI cable for the PS5?"));
        message(sql, pgId, dm, r2, now.minus(Duration.ofMinutes(160)), crypto.dmBody(key, "Sure, it's in my drawer. Take it after 7."));
        long last = message(sql, pgId, dm, r1, now.minus(Duration.ofMinutes(150)), crypto.dmBody(key, "Thanks! Will return it tomorrow."));
        // Karthik (r2) has not read the latest DM yet; Arjun (r1) has.
        sql.update("UPDATE chat_members SET last_read_id = ? WHERE channel_id = ? AND member_id = ?", last, dm, r1);
    }

    private static long channel(Sql sql, long pgId, String kind) {
        return sql.queryOne("SELECT id FROM chat_channels WHERE pg_id = ? AND kind = ?", rs -> rs.getLong(1), pgId, kind)
                .orElseThrow();
    }

    private static long message(Sql sql, long pgId, long channelId, long authorId, Instant at, String body) {
        return sql.insert(
                        "INSERT INTO chat_messages (pg_id, channel_id, author_id, body, created_at) VALUES (?,?,?,?,?)",
                        pgId, channelId, authorId, body, at.toString())
                .orElseThrow();
    }
}
