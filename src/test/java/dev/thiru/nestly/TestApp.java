package dev.thiru.nestly;

import dev.thiru.nestly.core.Deps;
import in.jolt.JoltConfig;
import in.jolt.test.JoltTest;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.security.spec.ECGenParameterSpec;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Shared integration-test harness: the real app (migrations + demo seed) on a temp SQLite file,
 * driven in-process through {@link JoltTest} (no socket). {@link #login} signs in like a browser,
 * with a real ECDSA P-256 device key per member, so device binding is exercised too.
 *
 * <p>Demo accounts (password "nestly-demo"): SRV-0001 owner, SRV-0002 manager, SRV-0003 kitchen,
 * SRV-0004..SRV-0009 residents (rooms allotted); GRN-0001 owner, GRN-0002/3 residents of a second
 * PG, for tenant-isolation tests.
 *
 * <pre>
 * TestApp t = TestApp.start();
 * String tok = t.login("SRV-0004");
 * t.as(tok, t.http().get("/api/rooms")).expect(200);
 * t.close();
 * </pre>
 */
public final class TestApp implements AutoCloseable {
    public static final String SECRET = "test-secret-test-secret-test-secret-123";

    private final Main.Booted booted;
    private final JoltTest http;
    private final Path dir;
    private final MutableClock clock;
    private final Map<String, KeyPair> keys = new HashMap<>();

    private TestApp(Main.Booted booted, Path dir, MutableClock clock) {
        this.booted = booted;
        this.http = JoltTest.of(booted.app());
        this.dir = dir;
        this.clock = clock;
    }

    /** Starts at 2026-12-07 10:00 IST (a Monday). */
    public static TestApp start() {
        return start(Instant.parse("2026-12-07T04:30:00Z"));
    }

    public static TestApp start(Instant now) {
        return start(now, cfg -> cfg);
    }

    /**
     * Starts with a tweaked config, e.g. {@code cfg -> new AppConfig(..., List.of("10.0.0.0/8"), true)}.
     * The base config seeds the demo data explicitly (DEMO_SEED defaults to false in production).
     */
    public static TestApp start(Instant now, java.util.function.UnaryOperator<AppConfig> tweak) {
        try {
            Path dir = Files.createTempDirectory("nestly-test");
            AppConfig cfg = tweak.apply(new AppConfig(
                    0, SECRET, "jdbc:sqlite:" + dir.resolve("t.db").toString().replace('\\', '/'),
                    dir.resolve("no-static"), "admin@nestly.test", "admin-password-123", true, List.of(), false));
            MutableClock clock = new MutableClock(now);
            return new TestApp(Main.build(cfg, JoltConfig.defaults(), clock), dir, clock);
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    public JoltTest http() {
        return http;
    }

    public Deps deps() {
        return booted.deps();
    }

    public MutableClock clock() {
        return clock;
    }

    /** Adds the bearer token to a call. */
    public JoltTest.Call as(String token, JoltTest.Call call) {
        return call.header("Authorization", "Bearer " + token).header("Sec-Fetch-Site", "same-origin");
    }

    /** Signs in as a demo member with this member's device key; returns the access token. */
    @SuppressWarnings("unchecked")
    public String login(String memberCode) {
        return login(memberCode, "nestly-demo");
    }

    @SuppressWarnings("unchecked")
    public String login(String memberCode, String password) {
        JoltTest.Result r = http.post("/api/auth/login")
                .header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("loginId", memberCode, "password", password, "device", proof(memberCode)))
                .send();
        if (r.status() != 200) {
            throw new AssertionError("login " + memberCode + " -> " + r.status() + " " + r.text());
        }
        return (String) r.json(Map.class).get("accessToken");
    }

    public String loginPlatformAdmin() {
        JoltTest.Result r = http.post("/api/auth/login")
                .header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("loginId", "admin@nestly.test", "password", "admin-password-123"))
                .expect(200);
        return (String) r.json(Map.class).get("accessToken");
    }

    /** A fresh device proof for {@code who} (one stable key per name). */
    @SuppressWarnings("unchecked")
    public Map<String, Object> proof(String who) {
        try {
            KeyPair kp = keys.computeIfAbsent(who, k -> newKey());
            String nonce = (String) http.post("/api/auth/challenge").header("Sec-Fetch-Site", "same-origin")
                    .json(Map.of()).expect(200).json(Map.class).get("nonce");
            Signature s = Signature.getInstance("SHA256withECDSAinP1363Format");
            s.initSign(kp.getPrivate());
            s.update(nonce.getBytes(StandardCharsets.UTF_8));
            return Map.of(
                    "publicKey", Base64.getEncoder().encodeToString(kp.getPublic().getEncoded()),
                    "nonce", nonce,
                    "signature", Base64.getEncoder().encodeToString(s.sign()),
                    "label", "Test device " + who);
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    private static KeyPair newKey() {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"));
            return g.generateKeyPair();
        } catch (java.security.GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    public void close() {
        booted.close();
        try (var files = Files.walk(dir)) {
            files.sorted(java.util.Comparator.reverseOrder()).forEach(p -> p.toFile().delete());
        } catch (java.io.IOException ignored) {
            // temp dir
        }
    }

    /** A clock tests can move: {@code t.clock().set(Instant.parse(...))} or {@code advance(...)}. */
    public static final class MutableClock extends Clock {
        private volatile Instant now;

        MutableClock(Instant now) {
            this.now = now;
        }

        public void set(Instant instant) {
            now = instant;
        }

        public void advance(java.time.Duration d) {
            now = now.plus(d);
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            MutableClock self = this;
            return new Clock() {
                @Override
                public ZoneId getZone() {
                    return zone;
                }

                @Override
                public Clock withZone(ZoneId z) {
                    return self.withZone(z);
                }

                @Override
                public Instant instant() {
                    return self.instant();
                }
            };
        }

        @Override
        public Instant instant() {
            return now;
        }
    }
}
