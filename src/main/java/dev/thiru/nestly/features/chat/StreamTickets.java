package dev.thiru.nestly.features.chat;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.web.ApiError;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/**
 * One-time tickets that let {@code EventSource} (which cannot send an Authorization header) open
 * the chat stream. A ticket is random, bound to one member, PG and active device, valid for 60
 * seconds and removed the moment it is used. Kept in memory: a restart only forces clients to fetch
 * a new one.
 */
public final class StreamTickets {
    static final Duration TTL = Duration.ofSeconds(60);
    static final int MAX_TICKETS = 10_000;

    /** @param deviceId the active device of the session that asked for the ticket */
    public record Ticket(long memberId, long pgId, long deviceId, Instant expiresAt) {}

    private final Map<String, Ticket> tickets = new ConcurrentHashMap<>();
    private final Clock clock;

    public StreamTickets(Clock clock) {
        this.clock = clock;
    }

    public String issue(long memberId, long pgId, long deviceId) {
        if (tickets.size() >= MAX_TICKETS) {
            purge();
            if (tickets.size() >= MAX_TICKETS) {
                throw new ApiError(503, null, "Too many pending chat connections; try again shortly");
            }
        }
        String ticket = Codes.randomHex(24);
        tickets.put(ticket, new Ticket(memberId, pgId, deviceId, clock.instant().plus(TTL)));
        return ticket;
    }

    /** Removes and returns the ticket if it exists and has not expired (single use). */
    public Optional<Ticket> consume(String ticket) {
        if (ticket == null || ticket.isBlank()) {
            return Optional.empty();
        }
        Ticket t = tickets.remove(ticket);
        if (t == null || !clock.instant().isBefore(t.expiresAt())) {
            return Optional.empty();
        }
        return Optional.of(t);
    }

    /** Drops expired tickets; run periodically. */
    public void purge() {
        Instant now = clock.instant();
        tickets.values().removeIf(t -> !now.isBefore(t.expiresAt()));
    }

    int size() {
        return tickets.size();
    }
}
