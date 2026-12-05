package dev.thiru.nestly;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.crypto.E2e;
import in.jolt.JoltConfig;
import in.jolt.test.JoltTest;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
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

    /** The test's temp directory: the SQLite file t.db (and its -wal/-shm) live here. */
    public Path dir() {
        return dir;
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

    // ------------------------------------------------------------------ end-to-end keys, as a browser holds them

    private final Map<String, KeyPair> memberKeys = new HashMap<>();

    /**
     * A member key pair as the browser makes it at join/signup: the request body part
     * {@code {publicKey, privateWrap}}. The pair is remembered under {@code who} ({@link #keyOf}).
     */
    public dev.thiru.nestly.features.keys.Keys.NewMemberKey newMemberKey(String who, String password) {
        KeyPair kp = E2e.newKeyPair();
        memberKeys.put(who, kp);
        return new dev.thiru.nestly.features.keys.Keys.NewMemberKey(
                E2e.spki(kp.getPublic()), E2e.passwordWrap(E2e.scalar(kp.getPrivate()), password, FAST_SALT));
    }

    /** One salt for every test key, so PBKDF2 runs once per password per JVM (tests only). */
    private static final byte[] FAST_SALT = java.util.Arrays.copyOf(E2e.sha256(E2e.utf8("nestly-test-salt")), 16);

    public PrivateKey keyOf(String who) {
        return memberKeys.get(who).getPrivate();
    }

    public String publicOf(String who) {
        return E2e.spki(memberKeys.get(who).getPublic());
    }

    /** Unwraps a member's stored private key with their password, like the browser at sign-in. */
    public PrivateKey unlock(String memberCode, String password) {
        String wrap = booted.deps().db().queryOne(
                        "SELECT k.private_wrap FROM member_keys k JOIN members m ON m.id = k.member_id WHERE m.member_code = ?",
                        rs -> rs.getString(1), memberCode)
                .orElseThrow(() -> new AssertionError("no key for " + memberCode));
        return E2e.privateKey(E2e.passwordUnwrap(booted.deps().fromJson(wrap, E2e.PasswordWrap.class), password));
    }

    public PrivateKey unlock(String memberCode) {
        return unlock(memberCode, "nestly-demo");
    }

    /** base64 SPKI of the PG key of {@code memberCode}'s PG. */
    public String pgPublicKey(String memberCode) {
        return booted.deps().db().queryOne(
                        "SELECT k.public_key FROM pg_keys k JOIN members m ON m.pg_id = k.pg_id WHERE m.member_code = ?",
                        rs -> rs.getString(1), memberCode)
                .orElseThrow();
    }

    /** Current member public key (SPKI) of a member, or null. */
    public String memberPublicKey(String memberCode) {
        return booted.deps().db().queryOne(
                        "SELECT k.public_key FROM member_keys k JOIN members m ON m.id = k.member_id WHERE m.member_code = ?",
                        rs -> rs.getString(1), memberCode)
                .orElse(null);
    }

    /** Encrypted PII as the admin's browser sends it: sealed JSON wrapped to the PG key (and the member). */
    public dev.thiru.nestly.features.keys.Keys.SealedPiiReq sealPii(String pgSpki, String memberSpki, Map<String, String> fields) {
        byte[] key = E2e.random(32);
        return new dev.thiru.nestly.features.keys.Keys.SealedPiiReq(
                E2e.seal(key, E2e.utf8(booted.deps().toJson(fields))), E2e.wrap(key, pgSpki),
                memberSpki == null ? null : E2e.wrap(key, memberSpki));
    }

    /** Opens a SealedPii JSON map from the API with whichever wrap {@code key} can open. */
    @SuppressWarnings("unchecked")
    public Map<String, Object> openPii(Map<String, Object> sealedPii, PrivateKey key) {
        E2e.Sealed sealed = booted.deps().fromJson(booted.deps().toJson(sealedPii.get("sealed")), E2e.Sealed.class);
        for (Object w : (List<Object>) sealedPii.get("wraps")) {
            E2e.KeyWrap wrap = booted.deps().fromJson(booted.deps().toJson(w), E2e.KeyWrap.class);
            try {
                byte[] content = E2e.unwrap(wrap, key);
                return booted.deps().fromJson(new String(E2e.open(content, sealed), StandardCharsets.UTF_8), Map.class);
            } catch (RuntimeException wrongKey) {
                // try the next wrap
            }
        }
        throw new AssertionError("no wrap opens with this key");
    }

    /** The PG private key of a PG, unwrapped from {@code memberCode}'s grant with their member key. */
    public PrivateKey pgPrivate(String memberCode, PrivateKey memberKey) {
        String wrap = booted.deps().db().queryOne(
                        "SELECT g.wrap FROM pg_key_grants g JOIN members m ON m.id = g.member_id WHERE m.member_code = ?",
                        rs -> rs.getString(1), memberCode)
                .orElseThrow(() -> new AssertionError("no grant for " + memberCode));
        return E2e.privateKey(E2e.unwrap(booted.deps().fromJson(wrap, E2e.KeyWrap.class), memberKey));
    }

    /** An encrypted upload as the browser makes it: multipart parts "file" (ciphertext) and "envelope". */
    public Map<String, Object> sealFile(byte[] plain, String... recipientSpkis) {
        byte[] key = E2e.random(32);
        E2e.Sealed s = E2e.seal(key, plain);
        List<E2e.KeyWrap> wraps = java.util.Arrays.stream(recipientSpkis).map(spki -> E2e.wrap(key, spki)).toList();
        return Map.of("ciphertext", E2e.unb64(s.ct()), "envelope", booted.deps().toJson(new E2e.FileEnvelope(1, s.iv(), wraps)),
                "key", key);
    }

    /**
     * Strips long base64 runs (ciphertext, wraps, keys) from a response so PII scans do not trip
     * on random base64 such as "+91". Formatted phone numbers and emails never form such runs.
     */
    public static String withoutCiphertext(String body) {
        return body.replaceAll("[A-Za-z0-9+/]{20,}={0,2}", "<b64>");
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
