package dev.thiru.nestly.features.auth;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.web.ApiError;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Single-use login nonces. A device proves possession of its private key by signing one; a nonce
 * can be consumed once and expires after {@link #TTL}, so a captured signature cannot be replayed.
 */
public final class Challenges {
    static final Duration TTL = Duration.ofMinutes(2);
    static final int MAX_OUTSTANDING = 20_000;

    private final Map<String, Instant> nonces = new ConcurrentHashMap<>();
    private final Clock clock;

    public Challenges(Clock clock) {
        this.clock = clock;
    }

    public record Issued(String nonce, String expiresAt) {}

    public Issued issue() {
        if (nonces.size() >= MAX_OUTSTANDING) {
            purge();
            if (nonces.size() >= MAX_OUTSTANDING) {
                throw new ApiError(503, null, "Too many sign-in attempts, try again shortly");
            }
        }
        String nonce = Codes.randomHex(24);
        Instant expires = clock.instant().plus(TTL);
        nonces.put(nonce, expires);
        return new Issued(nonce, expires.toString());
    }

    /** Removes the nonce; true only if it existed and had not expired. */
    public boolean consume(String nonce) {
        if (nonce == null) {
            return false;
        }
        Instant expires = nonces.remove(nonce);
        return expires != null && expires.isAfter(clock.instant());
    }

    public void purge() {
        Instant now = clock.instant();
        nonces.values().removeIf(exp -> !exp.isAfter(now));
    }
}
