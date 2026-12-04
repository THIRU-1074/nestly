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
 *   <li>DEMO_SEED (true: seed the demo PG "Sunrise Residency" into an empty database)
 *   <li>TRUST_PROXY (comma-separated CIDRs whose X-Forwarded-* headers are trusted)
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
        List<String> trustProxy) {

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
                Boolean.parseBoolean(env("DEMO_SEED", "true")),
                proxies.isBlank()
                        ? List.of()
                        : Arrays.stream(proxies.split(",")).map(String::strip).filter(s -> !s.isEmpty()).toList());
    }

    private static String env(String key, String fallback) {
        String v = System.getenv(key);
        return v == null || v.isBlank() ? fallback : v;
    }

    @Override
    public String toString() {
        return "AppConfig[port=" + port + ", dbUrl=" + dbUrl + ", staticDir=" + staticDir
                + ", admin=" + (adminEmail != null) + ", demoSeed=" + demoSeed + ", trustProxy=" + trustProxy + "]";
    }
}
