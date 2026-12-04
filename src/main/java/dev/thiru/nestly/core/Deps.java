package dev.thiru.nestly.core;

import in.jolt.JsonMapper;
import in.jolt.db.Db;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;

/**
 * Everything a feature's routes need, wired once in Main. No DI container: features receive this
 * record in their constructor.
 *
 * @param db the SQLite pool (also a {@link in.jolt.db.Sql}); use {@code db.inTransaction(TxMode.IMMEDIATE, sql -> ...)} for multi-statement writes
 * @param clock UTC clock; tests pass a fixed one
 * @param zone PG local time zone (Asia/Kolkata) for "today", meal cut-offs and bookings
 * @param json Jolt's JSON mapper, for JSON stored in TEXT columns
 */
public record Deps(Db db, Clock clock, ZoneId zone, JsonMapper json, Audit audit, Members members) {

    public Instant now() {
        return clock.instant();
    }

    /** ISO-8601 UTC timestamp string, the format stored in every *_at column. */
    public String nowText() {
        return clock.instant().toString();
    }

    public LocalDate today() {
        return LocalDate.now(clock.withZone(zone));
    }

    public LocalDateTime localNow() {
        return LocalDateTime.now(clock.withZone(zone));
    }

    public String toJson(Object value) {
        return new String(json.write(value), StandardCharsets.UTF_8);
    }

    public <T> T fromJson(String text, Class<T> type) {
        return json.read(text.getBytes(StandardCharsets.UTF_8), type);
    }
}
