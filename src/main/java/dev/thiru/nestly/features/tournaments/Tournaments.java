package dev.thiru.nestly.features.tournaments;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.web.ApiError;
import in.jolt.db.Sql;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Random;

/**
 * Single-elimination tournaments: rows, views and the bracket. Methods take a {@link Sql} so the
 * routes run them inside one IMMEDIATE transaction (and the demo seed can reuse them). Permission
 * checks live in {@link TournamentRoutes}; tenant scoping lives here (every lookup takes pgId).
 *
 * <p>Bracket layout: rounds are numbered from 1, slots from 0. The winner of (round, slot) plays in
 * (round + 1, slot / 2), as p1 when the slot is even and p2 when it is odd.
 */
public final class Tournaments {

    /** Mirrors Tournament in types.ts. */
    public record Tournament(
            long id, String name, String game, String description, String status, int maxPlayers,
            String registrationClosesAt, String startsAt, MemberPublic createdBy, List<MemberPublic> participants,
            boolean registered, MemberPublic winner) {}

    /** Mirrors Match in types.ts. */
    public record Match(long id, int round, int slot, MemberPublic p1, MemberPublic p2, MemberPublic winner, String score) {}

    /** Mirrors TournamentDetail in types.ts (Tournament fields plus matches and rounds). */
    public record TournamentDetail(
            long id, String name, String game, String description, String status, int maxPlayers,
            String registrationClosesAt, String startsAt, MemberPublic createdBy, List<MemberPublic> participants,
            boolean registered, MemberPublic winner, List<Match> matches, int rounds) {}

    /** Mirrors LeaderRow in types.ts. */
    public record LeaderRow(MemberPublic member, int titles, int matchWins) {}

    /** A tournaments row. */
    public record Row(
            long id, long pgId, String name, String game, String description, String status, int maxPlayers,
            String registrationClosesAt, String startsAt, int rounds, Long winnerId, long createdBy) {}

    /** One stored match. */
    record MatchRow(long id, int round, int slot, Long p1, Long p2, Long winner, String score) {}

    /** A first-round pairing; {@code p2 == null} is a bye. */
    public record Pairing(long p1, Long p2) {}

    private static final String ROW_SELECT =
            "SELECT id, pg_id, name, game, description, status, max_players, registration_closes_at, starts_at,"
                    + " rounds, winner_id, created_by FROM tournaments";

    private final Deps deps;
    private final Random random;

    /** @param random seeding source; tests and the demo seed pass a seeded one */
    public Tournaments(Deps deps, Random random) {
        this.deps = deps;
        this.random = random;
    }

    // ------------------------------------------------------------------ bracket maths

    /** The smallest power of two that is at least {@code n}. */
    public static int bracketSize(int n) {
        int size = 1;
        while (size < n) {
            size <<= 1;
        }
        return size;
    }

    /**
     * Shuffles the players and pairs them for round 1 of a bracket of size {@code bracketSize(n)}:
     * match i gets players[i] against players[m + i], or a bye when there is no such player.
     */
    public static List<Pairing> firstRound(List<Long> players, Random random) {
        List<Long> shuffled = new ArrayList<>(players);
        Collections.shuffle(shuffled, random);
        int m = bracketSize(shuffled.size()) / 2;
        List<Pairing> out = new ArrayList<>(m);
        for (int i = 0; i < m; i++) {
            out.add(new Pairing(shuffled.get(i), m + i < shuffled.size() ? shuffled.get(m + i) : null));
        }
        return out;
    }

    // ------------------------------------------------------------------ rows

    private static Row mapRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Row(
                rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getString(5), rs.getString(6),
                rs.getInt(7), rs.getString(8), rs.getString(9), rs.getInt(10),
                rs.getObject(11) == null ? null : rs.getLong(11), rs.getLong(12));
    }

    /** The tournament in the caller's PG, else 404. */
    public Row row(Sql sql, long pgId, long id) {
        return sql.queryOne(ROW_SELECT + " WHERE pg_id = ? AND id = ?", Tournaments::mapRow, pgId, id)
                .orElseThrow(() -> ApiError.notFound("Tournament"));
    }

    /** Registered member ids in registration order. */
    public List<Long> players(Sql sql, long tournamentId) {
        return sql.query(
                "SELECT member_id FROM tournament_players WHERE tournament_id = ? ORDER BY registered_at, member_id",
                rs -> rs.getLong(1), tournamentId);
    }

    List<MatchRow> matches(Sql sql, long tournamentId) {
        return sql.query(
                "SELECT id, round, slot, p1_id, p2_id, winner_id, score FROM tournament_matches"
                        + " WHERE tournament_id = ? ORDER BY round, slot",
                rs -> new MatchRow(
                        rs.getLong(1), rs.getInt(2), rs.getInt(3), nullableLong(rs, 4), nullableLong(rs, 5),
                        nullableLong(rs, 6), rs.getString(7)),
                tournamentId);
    }

    private static Long nullableLong(java.sql.ResultSet rs, int col) throws java.sql.SQLException {
        Object o = rs.getObject(col);
        return o == null ? null : rs.getLong(col);
    }

    private MatchRow match(Sql sql, long tournamentId, int round, int slot) {
        return sql.queryOne(
                        "SELECT id, round, slot, p1_id, p2_id, winner_id, score FROM tournament_matches"
                                + " WHERE tournament_id = ? AND round = ? AND slot = ?",
                        rs -> new MatchRow(rs.getLong(1), rs.getInt(2), rs.getInt(3), nullableLong(rs, 4),
                                nullableLong(rs, 5), nullableLong(rs, 6), rs.getString(7)),
                        tournamentId, round, slot)
                .orElseThrow(() -> new IllegalStateException("bracket is missing round " + round + " slot " + slot));
    }

    // ------------------------------------------------------------------ views

    public List<Tournament> list(Sql sql, long pgId, long viewerId) {
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        Map<Long, List<Long>> playersByTournament = new HashMap<>();
        sql.query(
                        "SELECT tp.tournament_id, tp.member_id FROM tournament_players tp"
                                + " JOIN tournaments t ON t.id = tp.tournament_id WHERE t.pg_id = ?"
                                + " ORDER BY tp.registered_at, tp.member_id",
                        rs -> new long[] {rs.getLong(1), rs.getLong(2)}, pgId)
                .forEach(p -> playersByTournament.computeIfAbsent(p[0], k -> new ArrayList<>()).add(p[1]));
        List<Row> rows = sql.query(
                ROW_SELECT + " WHERE pg_id = ? ORDER BY CASE status WHEN 'IN_PROGRESS' THEN 0 WHEN 'REGISTRATION' THEN 1"
                        + " ELSE 2 END, starts_at DESC, id DESC",
                Tournaments::mapRow, pgId);
        List<Tournament> out = new ArrayList<>(rows.size());
        for (Row r : rows) {
            out.add(view(r, playersByTournament.getOrDefault(r.id(), List.of()), members, viewerId));
        }
        return out;
    }

    public Tournament view(Sql sql, Row r, long viewerId) {
        return view(r, players(sql, r.id()), deps.members().all(sql, r.pgId()), viewerId);
    }

    private static Tournament view(Row r, List<Long> playerIds, Map<Long, MemberPublic> members, long viewerId) {
        List<MemberPublic> participants = new ArrayList<>(playerIds.size());
        for (Long id : playerIds) {
            MemberPublic m = members.get(id);
            if (m != null) {
                participants.add(m);
            }
        }
        return new Tournament(
                r.id(), r.name(), r.game(), r.description(), r.status(), r.maxPlayers(), r.registrationClosesAt(),
                r.startsAt(), members.get(r.createdBy()), participants, playerIds.contains(viewerId),
                r.winnerId() == null ? null : members.get(r.winnerId()));
    }

    public TournamentDetail detail(Sql sql, long pgId, long id, long viewerId) {
        Row r = row(sql, pgId, id);
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        Tournament t = view(r, players(sql, r.id()), members, viewerId);
        List<Match> matches = new ArrayList<>();
        for (MatchRow m : matches(sql, r.id())) {
            matches.add(new Match(m.id(), m.round(), m.slot(), get(members, m.p1()), get(members, m.p2()),
                    get(members, m.winner()), m.score()));
        }
        return new TournamentDetail(
                t.id(), t.name(), t.game(), t.description(), t.status(), t.maxPlayers(), t.registrationClosesAt(),
                t.startsAt(), t.createdBy(), t.participants(), t.registered(), t.winner(), matches, r.rounds());
    }

    private static MemberPublic get(Map<Long, MemberPublic> members, Long id) {
        return id == null ? null : members.get(id);
    }

    public List<LeaderRow> leaderboard(Sql sql, long pgId) {
        Map<Long, MemberPublic> members = deps.members().all(sql, pgId);
        Map<Long, int[]> stats = new HashMap<>();
        sql.query(
                        "SELECT winner_id, COUNT(*) FROM tournaments WHERE pg_id = ? AND status = 'COMPLETED'"
                                + " AND winner_id IS NOT NULL GROUP BY winner_id",
                        rs -> new long[] {rs.getLong(1), rs.getLong(2)}, pgId)
                .forEach(r -> stats.computeIfAbsent(r[0], k -> new int[2])[0] = (int) r[1]);
        // Byes do not count: only decided matches where both players were present.
        sql.query(
                        "SELECT m.winner_id, COUNT(*) FROM tournament_matches m JOIN tournaments t ON t.id = m.tournament_id"
                                + " WHERE t.pg_id = ? AND t.status <> 'CANCELLED' AND m.winner_id IS NOT NULL"
                                + " AND m.p1_id IS NOT NULL AND m.p2_id IS NOT NULL GROUP BY m.winner_id",
                        rs -> new long[] {rs.getLong(1), rs.getLong(2)}, pgId)
                .forEach(r -> stats.computeIfAbsent(r[0], k -> new int[2])[1] = (int) r[1]);
        List<LeaderRow> out = new ArrayList<>();
        stats.forEach((memberId, s) -> {
            MemberPublic m = members.get(memberId);
            if (m != null) {
                out.add(new LeaderRow(m, s[0], s[1]));
            }
        });
        out.sort((a, b) -> {
            if (a.titles() != b.titles()) {
                return Integer.compare(b.titles(), a.titles());
            }
            if (a.matchWins() != b.matchWins()) {
                return Integer.compare(b.matchWins(), a.matchWins());
            }
            return a.member().displayName().compareToIgnoreCase(b.member().displayName());
        });
        return out;
    }

    // ------------------------------------------------------------------ bracket writes

    /**
     * Builds the whole bracket for a REGISTRATION tournament with at least two players: round 1 from
     * a random seeding, later rounds empty, byes auto-advanced. Call inside an IMMEDIATE transaction.
     */
    public void start(Sql sql, Row t) {
        if (!"REGISTRATION".equals(t.status())) {
            throw ApiError.conflict("INVALID_STATE", "Only a tournament in registration can be started");
        }
        List<Long> players = players(sql, t.id());
        if (players.size() < 2) {
            throw ApiError.conflict("INVALID_STATE", "At least 2 players are needed to start");
        }
        int size = bracketSize(players.size());
        int rounds = Integer.numberOfTrailingZeros(size);
        List<Pairing> first = firstRound(players, random);
        for (int i = 0; i < first.size(); i++) {
            Pairing p = first.get(i);
            sql.update(
                    "INSERT INTO tournament_matches (tournament_id, round, slot, p1_id, p2_id) VALUES (?,?,?,?,?)",
                    t.id(), 1, i, p.p1(), p.p2());
        }
        for (int round = 2; round <= rounds; round++) {
            int count = size >> round;
            for (int slot = 0; slot < count; slot++) {
                sql.update("INSERT INTO tournament_matches (tournament_id, round, slot) VALUES (?,?,?)", t.id(), round, slot);
            }
        }
        sql.update("UPDATE tournaments SET status = 'IN_PROGRESS', rounds = ? WHERE id = ? AND pg_id = ?",
                rounds, t.id(), t.pgId());
        Row started = new Row(t.id(), t.pgId(), t.name(), t.game(), t.description(), "IN_PROGRESS", t.maxPlayers(),
                t.registrationClosesAt(), t.startsAt(), rounds, null, t.createdBy());
        for (int i = 0; i < first.size(); i++) {
            Pairing p = first.get(i);
            if (p.p2() == null) {
                sql.update("UPDATE tournament_matches SET winner_id = ? WHERE tournament_id = ? AND round = 1 AND slot = ?",
                        p.p1(), t.id(), i);
                advance(sql, started, 1, i, null, p.p1());
            }
        }
    }

    /**
     * Records (or corrects) the winner of a match with both players present. A correction is allowed
     * only while the next-round match it feeds is undecided; the advanced player is then replaced.
     */
    public void recordResult(Sql sql, Row t, long matchId, long winnerId, String score) {
        MatchRow m = matches(sql, t.id()).stream()
                .filter(x -> x.id() == matchId)
                .findFirst()
                .orElseThrow(() -> ApiError.notFound("Match"));
        boolean isFinal = m.round() == t.rounds();
        boolean open = "IN_PROGRESS".equals(t.status()) || ("COMPLETED".equals(t.status()) && isFinal);
        if (!open) {
            throw ApiError.conflict("INVALID_STATE", "Results can only be recorded while the tournament is in progress");
        }
        if (m.p1() == null || m.p2() == null) {
            throw ApiError.conflict("INVALID_STATE", "This match does not have both players yet");
        }
        if (winnerId != m.p1() && winnerId != m.p2()) {
            throw new ApiError(422, null, "Validation failed", Map.of("winnerId", "must be one of the two players"));
        }
        Long previous = m.winner();
        if (previous != null && !isFinal) {
            MatchRow next = match(sql, t.id(), m.round() + 1, m.slot() / 2);
            if (next.winner() != null) {
                throw ApiError.conflict("INVALID_STATE", "The next round is already decided; this result can no longer change");
            }
        }
        sql.update("UPDATE tournament_matches SET winner_id = ?, score = ? WHERE id = ? AND tournament_id = ?",
                winnerId, score == null ? "" : score.strip(), m.id(), t.id());
        advance(sql, t, m.round(), m.slot(), previous, winnerId);
    }

    /** Moves {@code winner} of (round, slot) forward, replacing {@code previous} if it was there. */
    private void advance(Sql sql, Row t, int round, int slot, Long previous, long winner) {
        if (round >= t.rounds()) {
            sql.update("UPDATE tournaments SET status = 'COMPLETED', winner_id = ? WHERE id = ? AND pg_id = ?",
                    winner, t.id(), t.pgId());
            return;
        }
        MatchRow next = match(sql, t.id(), round + 1, slot / 2);
        String column = slot % 2 == 0 ? "p1_id" : "p2_id";
        Long current = slot % 2 == 0 ? next.p1() : next.p2();
        if (current != null && !Objects.equals(current, previous) && !Objects.equals(current, winner)) {
            throw new IllegalStateException("bracket slot holds an unexpected player");
        }
        sql.update("UPDATE tournament_matches SET " + column + " = ? WHERE id = ?", winner, next.id());
    }
}
