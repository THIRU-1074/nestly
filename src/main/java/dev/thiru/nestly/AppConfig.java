package dev.thiru.nestly;

import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;

/**
 * Environment settings.
 *
 * <ul>
 *   <li>PORT (8080), JOLT_BIND_ADDRESS (127.0.0.1; the Docker image sets 0.0.0.0)
 *   <li>JWT_SECRET (required, at least 32 characters)
 *   <li>DB_URL (jdbc:sqlite:data/nestly.db)
 *   <li>STATIC_DIR (web/dist; skipped with a warning when missing, for API-only dev)
 *   <li>ADMIN_EMAIL + ADMIN_PASSWORD (optional platform admin; both or neither)
 *   <li>DEMO_SEED (default false; true seeds the demo PGs "Sunrise Residency" and a second PG into
 *       an empty database, for demos and scripts/smoke.mjs)
 *   <li>TRUST_PROXY (comma-separated IPs/CIDRs, e.g. {@code 10.0.0.0/8}, whose X-Forwarded-For,
 *       -Proto and -Host headers are trusted; empty trusts nobody). Behind a TLS-terminating proxy
 *       this is what makes {@code req.scheme()} report https, and what RateLimit.perIp keys on.
 *   <li>COOKIE_SECURE (default false): true always marks the refresh cookie {@code Secure}. Without
 *       it the cookie is {@code Secure} only when the request arrived over https as seen through a
 *       trusted proxy (TRUST_PROXY). Set it in production so a missing or wrong TRUST_PROXY can
 *       never send the refresh token over plain http.
 * </ul>
 */
public record AppConfig(
        int port,
        String jwtSecret,
        String dbUrl,
        Path staticDir,
        String adminEmail,
        String adminPassword,
        boolean demoSeed,
        List<String> trustProxy,
        boolean cookieSecure) {

    /** Without COOKIE_SECURE (tests and older callers): the cookie follows the request scheme. */
    public AppConfig(
            int port, String jwtSecret, String dbUrl, Path staticDir, String adminEmail, String adminPassword,
            boolean demoSeed, List<String> trustProxy) {
        this(port, jwtSecret, dbUrl, staticDir, adminEmail, adminPassword, demoSeed, trustProxy, false);
    }

    public static AppConfig load() {
        String secret = env("JWT_SECRET", null);
        if (secret == null || secret.length() < 32) {
            throw new IllegalStateException("JWT_SECRET must be set to at least 32 characters");
        }
        String email = env("ADMIN_EMAIL", null);
        String pw = env("ADMIN_PASSWORD", null);
        if ((email == null) != (pw == null)) {
            throw new IllegalStateException("Set both ADMIN_EMAIL and ADMIN_PASSWORD, or neither");
        }
        if (pw != null && pw.length() < 12) {
            throw new IllegalStateException("ADMIN_PASSWORD must be at least 12 characters");
        }
        String proxies = env("TRUST_PROXY", "");
        return new AppConfig(
                Integer.parseInt(env("PORT", "8080")),
                secret,
                env("DB_URL", "jdbc:sqlite:data/nestly.db"),
                Path.of(env("STATIC_DIR", "web/dist")),
                email,
                pw,
                Boolean.parseBoolean(env("DEMO_SEED", "false")),
                proxies.isBlank()
                        ? List.of()
                        : Arrays.stream(proxies.split(",")).map(String::strip).filter(s -> !s.isEmpty()).toList(),
                Boolean.parseBoolean(env("COOKIE_SECURE", "false")));
    }

    private static String env(String key, String fallback) {
        String v = System.getenv(key);
        return v == null || v.isBlank() ? fallback : v;
    }

    @Override
    public String toString() {
        return "AppConfig[port=" + port + ", dbUrl=" + dbUrl + ", staticDir=" + staticDir
                + ", admin=" + (adminEmail != null) + ", demoSeed=" + demoSeed + ", trustProxy=" + trustProxy
                + ", cookieSecure=" + cookieSecure + "]";
    }
}
