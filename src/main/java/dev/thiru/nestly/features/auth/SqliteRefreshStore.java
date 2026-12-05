package dev.thiru.nestly.features.auth;

import in.jolt.auth.RefreshStore;
import in.jolt.db.Db;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.time.Clock;
import java.time.Instant;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * A {@link RefreshStore} in SQLite (tables from V30__refresh_tokens.sql), so refresh sessions
 * survive restarts. Same rules as jolt-auth's in-memory store: at most {@link #PER_SUBJECT} live
 * tokens per subject (the oldest is dropped), redeemed tokens are kept until expiry to detect reuse,
 * and a revoked family is tombstoned until its last token would have expired. Every mutation runs in
 * an IMMEDIATE transaction, which makes {@link #rotate} atomic.
 *
 * <p>Callers must not invoke it from inside another open write transaction (it uses its own
 * connection); Nestly only touches tokens after its own transactions commit.
 */
public final class SqliteRefreshStore implements RefreshStore {
    static final int PER_SUBJECT = 20;

    private final Db db;
    private final Clock clock;

    public SqliteRefreshStore(Db db, Clock clock) {
        this.db = db;
        this.clock = clock;
    }

    private long now() {
        return clock.millis();
    }

    @Override
    public void save(Entry entry) {
        db.inTransaction(TxMode.IMMEDIATE, sql -> {
            if (revoked(sql, entry.family())) {
                throw new IllegalStateException("Refresh token family was revoked");
            }
            makeRoom(sql, entry.subject(), 1);
            insert(sql, entry);
            return null;
        });
    }

    @Override
    public Entry find(String hash) {
        return db.queryOne(
                        "SELECT hash, subject, family, expires_ms, used FROM refresh_tokens WHERE hash = ?",
                        rs -> new Entry(rs.getString(1), rs.getString(2), rs.getString(3),
                                Instant.ofEpochMilli(rs.getLong(4)), rs.getInt(5) != 0),
                        hash)
                .orElse(null);
    }

    @Override
    public boolean rotate(String oldHash, Entry next) {
        return db.inTransaction(TxMode.IMMEDIATE, sql -> {
            record Old(String subject, String family, long expires, boolean used) {}
            Optional<Old> old = sql.queryOne(
                    "SELECT subject, family, expires_ms, used FROM refresh_tokens WHERE hash = ?",
                    rs -> new Old(rs.getString(1), rs.getString(2), rs.getLong(3), rs.getInt(4) != 0),
                    oldHash);
            if (old.isEmpty()
                    || old.get().used()
                    || old.get().expires() <= now()
                    || !old.get().family().equals(next.family())
                    || revoked(sql, old.get().family())) {
                return false;
            }
            sql.update("UPDATE refresh_tokens SET used = 1 WHERE hash = ? AND used = 0", oldHash);
            makeRoom(sql, next.subject(), 1);
            insert(sql, next);
            return true;
        });
    }

    @Override
    public void revokeFamily(String family) {
        db.inTransaction(TxMode.IMMEDIATE, sql -> {
            Long until = sql.queryOne("SELECT MAX(expires_ms) FROM refresh_tokens WHERE family = ?",
                            rs -> rs.getObject(1) == null ? null : rs.getLong(1), family)
                    .orElse(null);
            sql.update("DELETE FROM refresh_tokens WHERE family = ?", family);
            tombstone(sql, family, until);
            return null;
        });
    }

    @Override
    public Set<String> revokeSubject(String subject) {
        return db.inTransaction(TxMode.IMMEDIATE, sql -> {
            Map<String, Long> until = new HashMap<>();
            sql.query("SELECT family, MAX(expires_ms) FROM refresh_tokens WHERE subject = ? GROUP BY family",
                            rs -> Map.entry(rs.getString(1), rs.getLong(2)), subject)
                    .forEach(e -> until.put(e.getKey(), e.getValue()));
            sql.update("DELETE FROM refresh_tokens WHERE subject = ?", subject);
            until.forEach((family, ms) -> tombstone(sql, family, ms));
            return new LinkedHashSet<>(until.keySet());
        });
    }

    /** Deletes expired tokens and tombstones; scheduled from Main. */
    public void purge() {
        long now = now();
        db.inTransaction(TxMode.IMMEDIATE, sql -> {
            sql.update("DELETE FROM refresh_tokens WHERE expires_ms <= ?", now);
            sql.update("DELETE FROM refresh_families_revoked WHERE until_ms <= ?", now);
            return null;
        });
    }

    private boolean revoked(Sql sql, String family) {
        return sql.queryOne("SELECT 1 FROM refresh_families_revoked WHERE family = ? AND until_ms > ?",
                        rs -> rs.getInt(1), family, now())
                .isPresent();
    }

    private void tombstone(Sql sql, String family, Long until) {
        if (until == null) {
            return;
        }
        sql.update(
                "INSERT INTO refresh_families_revoked (family, until_ms) VALUES (?, ?)"
                        + " ON CONFLICT (family) DO UPDATE SET until_ms = MAX(until_ms, excluded.until_ms)",
                family, until);
    }

    /** Drops the subject's oldest live tokens so that {@code extra} more fit under the cap. */
    private void makeRoom(Sql sql, String subject, int extra) {
        List<String> live = sql.query(
                "SELECT hash FROM refresh_tokens WHERE subject = ? AND used = 0 AND expires_ms > ?"
                        + " ORDER BY created_ms, rowid",
                rs -> rs.getString(1), subject, now());
        for (int i = 0; i < live.size() + extra - PER_SUBJECT && i < live.size(); i++) {
            sql.update("DELETE FROM refresh_tokens WHERE hash = ?", live.get(i));
        }
    }

    private void insert(Sql sql, Entry e) {
        sql.update(
                "INSERT INTO refresh_tokens (hash, subject, family, expires_ms, used, created_ms) VALUES (?,?,?,?,?,?)",
                e.hash(), e.subject(), e.family(), e.expires().toEpochMilli(), e.used() ? 1 : 0, now());
    }
}
