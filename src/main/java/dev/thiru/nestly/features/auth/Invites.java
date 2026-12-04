package dev.thiru.nestly.features.auth;

import java.time.Duration;

/** One-time invite codes: 8 characters, stored only as SHA-256, valid for {@link #TTL}. */
public final class Invites {
    public static final Duration TTL = Duration.ofDays(14);

    private Invites() {}
}
