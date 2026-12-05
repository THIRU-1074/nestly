package dev.thiru.nestly;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.features.auth.SqliteRefreshStore;
import in.jolt.HttpException;
import in.jolt.auth.JwtAuth;
import in.jolt.auth.RefreshTokens;
import in.jolt.test.JoltTest;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Refresh sessions persisted in SQLite (P3) and the refresh cookie's Secure flag (P1). */
class AuthPersistenceTest {
    static final Instant NOW = Instant.parse("2026-12-07T04:30:00Z");

    private static RefreshTokens tokens(TestApp t) {
        return RefreshTokens.of(JwtAuth.hs256(TestApp.SECRET))
                .store(new SqliteRefreshStore(t.deps().db(), Clock.systemUTC()));
    }

    @Test
    void refreshTokensSurviveARestartAndKeepReuseDetection() {
        try (TestApp t = TestApp.start()) {
            RefreshTokens.Pair first = tokens(t).issue("M:42");
            // A brand-new RefreshTokens + store over the same database: as after a restart.
            RefreshTokens.Pair second = tokens(t).refresh(first.refreshToken());
            assertNotEquals(first.refreshToken(), second.refreshToken());
            // Reusing the redeemed token revokes the whole family, including the newer token.
            assertThrows(HttpException.class, () -> tokens(t).refresh(first.refreshToken()));
            assertThrows(HttpException.class, () -> tokens(t).refresh(second.refreshToken()));

            RefreshTokens.Pair a = tokens(t).issue("M:7");
            RefreshTokens.Pair b = tokens(t).issue("M:7");
            tokens(t).revokeAll("M:7");
            assertThrows(HttpException.class, () -> tokens(t).refresh(a.refreshToken()));
            assertThrows(HttpException.class, () -> tokens(t).refresh(b.refreshToken()));
            RefreshTokens.Pair c = tokens(t).issue("M:7"); // a new sign-in still works
            tokens(t).refresh(c.refreshToken());
        }
    }

    @Test
    void perSubjectCapDropsTheOldestSession() {
        try (TestApp t = TestApp.start()) {
            RefreshTokens rt = tokens(t);
            RefreshTokens.Pair oldest = rt.issue("M:9");
            for (int i = 0; i < 20; i++) {
                rt.issue("M:9");
            }
            assertThrows(HttpException.class, () -> rt.refresh(oldest.refreshToken()));
        }
    }

    @Test
    void appSessionsAreStoredInTheDatabase() {
        try (TestApp t = TestApp.start()) {
            JoltTest.Result r = login(t, t.http().post("/api/auth/login"), "SRV-0004");
            String cookie = r.header("Set-Cookie").split(";")[0];
            int rows = t.deps().db().queryOne("SELECT COUNT(*) FROM refresh_tokens WHERE subject LIKE 'M:%'",
                    rs -> rs.getInt(1)).orElseThrow();
            assertEquals(1, rows);
            t.http().post("/api/auth/refresh").header("Sec-Fetch-Site", "same-origin").header("Cookie", cookie)
                    .json(Map.of()).expect(200);
        }
    }

    private static JoltTest.Result login(TestApp t, JoltTest.Call call, String code) {
        return call.header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("loginId", code, "password", "nestly-demo", "device", t.proof(code)))
                .expect(200);
    }

    private static boolean secure(JoltTest.Result r) {
        return r.header("Set-Cookie").contains("; Secure");
    }

    @Test
    void cookieIsSecureOverHttpsFromATrustedProxyOnly() {
        try (TestApp t = TestApp.start(NOW, cfg -> new AppConfig(cfg.port(), cfg.jwtSecret(), cfg.dbUrl(), cfg.staticDir(),
                cfg.adminEmail(), cfg.adminPassword(), true, List.of("10.0.0.0/8"), false))) {
            assertFalse(secure(login(t, t.http().post("/api/auth/login"), "SRV-0004")));
            assertTrue(secure(login(t, t.http().post("/api/auth/login").remoteAddress("10.20.30.40")
                    .header("X-Forwarded-For", "198.51.100.7").header("X-Forwarded-Proto", "https"), "SRV-0004")));
            // A client outside the trusted range cannot claim https.
            assertFalse(secure(login(t, t.http().post("/api/auth/login").remoteAddress("203.0.113.9")
                    .header("X-Forwarded-Proto", "https"), "SRV-0004")));
        }
    }

    @Test
    void cookieSecureForcesTheFlag() {
        try (TestApp t = TestApp.start(NOW, cfg -> new AppConfig(cfg.port(), cfg.jwtSecret(), cfg.dbUrl(), cfg.staticDir(),
                cfg.adminEmail(), cfg.adminPassword(), true, List.of(), true))) {
            assertTrue(secure(login(t, t.http().post("/api/auth/login"), "SRV-0004")));
        }
    }
}
