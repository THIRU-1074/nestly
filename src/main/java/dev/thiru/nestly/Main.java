package dev.thiru.nestly;

import dev.thiru.nestly.core.Audit;
import dev.thiru.nestly.core.Core;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.Members;
import dev.thiru.nestly.features.RegistryA;
import dev.thiru.nestly.features.RegistryB;
import dev.thiru.nestly.features.RegistryC;
import dev.thiru.nestly.features.auth.Accounts;
import dev.thiru.nestly.features.auth.AuthRoutes;
import dev.thiru.nestly.features.auth.Challenges;
import dev.thiru.nestly.features.auth.DeviceRoutes;
import dev.thiru.nestly.features.auth.Devices;
import dev.thiru.nestly.features.auth.SqliteRefreshStore;
import dev.thiru.nestly.features.files.FileRoutes;
import dev.thiru.nestly.features.keys.KeyRoutes;
import dev.thiru.nestly.features.keys.Keys;
import dev.thiru.nestly.features.members.MemberRoutes;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.features.pg.SettingsRoutes;
import dev.thiru.nestly.features.platform.PlatformRoutes;
import dev.thiru.nestly.features.rooms.RoomRoutes;
import dev.thiru.nestly.features.rooms.Rooms;
import dev.thiru.nestly.seed.DemoSeed;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Gate;
import in.jolt.App;
import in.jolt.Compress;
import in.jolt.Csrf;
import in.jolt.Jolt;
import in.jolt.JoltConfig;
import in.jolt.Logger;
import in.jolt.RateLimit;
import in.jolt.Reply;
import in.jolt.RequestId;
import in.jolt.Router;
import in.jolt.SecurityHeaders;
import in.jolt.Server;
import in.jolt.Static;
import in.jolt.auth.JwtAuth;
import in.jolt.auth.RefreshTokens;
import in.jolt.db.Db;
import in.jolt.db.Migrations;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.lang.System.Logger.Level;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.ZoneId;
import java.util.Map;

/** Composition root: config, SQLite + migrations, services, middleware, routes, static UI. */
public final class Main {
    private static final System.Logger LOG = System.getLogger("nestly");
    static final ZoneId ZONE = ZoneId.of("Asia/Kolkata");
    static final String CSP =
            "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
                    + "connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'";

    private Main() {}

    /** A built application: call {@code app.listen(port)}; {@link #close} releases the pool. */
    public record Booted(App app, Db db, Deps deps) implements AutoCloseable {
        @Override
        public void close() {
            db.close();
        }
    }

    public static String withPragmas(String url) {
        String sep = url.contains("?") ? "&" : "?";
        return url + sep + "journal_mode=WAL&busy_timeout=5000&foreign_keys=true&synchronous=NORMAL";
    }

    public static Booted build(AppConfig config, JoltConfig base, Clock clock) {
        createParent(config.dbUrl());
        Db db = Db.open(withPragmas(config.dbUrl()), 8, Duration.ofSeconds(10)).busyTimeout(Duration.ofSeconds(5));
        try {
            LOG.log(Level.INFO, "Migrations applied: " + Migrations.runClasspath(db, "db/migrations").size());

            JoltConfig jc = base.problemJson(true)
                    .maxBodyBytes(2_000_000)
                    .streamTimeouts(Duration.ofMinutes(2), Duration.ZERO);
            if (!config.trustProxy().isEmpty()) {
                jc = jc.trustProxy(config.trustProxy().toArray(String[]::new));
            }
            App app = Jolt.create(jc);

            Deps deps = new Deps(db, clock, ZONE, app.config().jsonMapper(), new Audit(clock), new Members());
            Pgs pgs = new Pgs(deps);
            Rooms rooms = new Rooms(deps);
            Devices devices = new Devices(deps);
            Accounts accounts = new Accounts(deps, pgs, devices);
            Keys keys = new Keys(deps);
            Challenges challenges = new Challenges(clock);
            JwtAuth jwt = JwtAuth.hs256(config.jwtSecret());
            // RefreshTokens reads the system clock for expiry, so the store does too.
            SqliteRefreshStore refreshStore = new SqliteRefreshStore(db, Clock.systemUTC());
            RefreshTokens tokens = RefreshTokens.of(jwt)
                    .store(refreshStore)
                    .accessTtl(Duration.ofMinutes(15))
                    .refreshTtl(Duration.ofDays(30))
                    .claims(accounts::claims);
            devices.sessionKiller(memberId -> tokens.revokeAll("M:" + memberId));

            if (config.adminEmail() != null) {
                boolean created = accounts.ensurePlatformAdmin(config.adminEmail(), config.adminPassword());
                LOG.log(Level.INFO, created ? "Platform admin created" : "Platform admin kept");
            }
            if (config.demoSeed()) {
                new DemoSeed(deps, pgs, keys).seedIfEmpty();
            }

            app.onError(ApiError.class, e -> Reply.status(e.status(), e.body()));
            app.use(RequestId.middleware());
            app.use(Logger.requests());
            app.use(SecurityHeaders.defaults()
                    .csp(CSP)
                    .hsts(Duration.ofDays(365), req -> "https".equalsIgnoreCase(req.scheme())));
            app.use(Compress.gzip());
            Duration minute = Duration.ofMinutes(1);
            app.use("/api/auth/login", RateLimit.perIp(15, minute));
            app.use("/api/auth/join", RateLimit.perIp(10, minute));
            app.use("/api/auth/challenge", RateLimit.perIp(40, minute));
            app.use("/api/auth/refresh", RateLimit.perIp(60, minute));
            app.use("/api/public", RateLimit.perIp(5, minute));
            app.use("/api/auth", Csrf.protect());
            app.use("/api", Gate.middleware(jwt, db));

            Router api = new Router();
            api.get("/health", (req, res) -> res.json(Map.of("status", Main.dbUp(db) ? "UP" : "DOWN")));
            new AuthRoutes(deps, challenges, devices, tokens, accounts, pgs, keys, config.cookieSecure()).register(api);
            new DeviceRoutes(devices).register(api);
            new PlatformRoutes(deps).register(api);
            new SettingsRoutes(deps, pgs).register(api);
            new MemberRoutes(deps, pgs, rooms, devices, accounts, keys).register(api);
            new RoomRoutes(deps, rooms).register(api);
            new FileRoutes(deps, keys).register(api);
            new KeyRoutes(deps, keys).register(api);
            Core core = new Core(app, pgs, rooms, devices, keys);
            RegistryA.register(api, deps, core);
            RegistryB.register(api, deps, core);
            RegistryC.register(api, deps, core);
            app.use("/api", api);

            app.every("challenge-purge", Duration.ofMinutes(1), challenges::purge);
            app.every("refresh-token-purge", Duration.ofHours(1), refreshStore::purge);
            app.onStop(db::close);
            serveStatic(app, config.staticDir());
            return new Booted(app, db, deps);
        } catch (RuntimeException | Error e) {
            db.close();
            throw e;
        }
    }

    static boolean dbUp(Db db) {
        try {
            return db.queryOne("SELECT 1", rs -> rs.getInt(1)).orElse(0) == 1;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private static void serveStatic(App app, Path dir) {
        Path abs = dir.toAbsolutePath().normalize();
        if (!Files.isDirectory(abs)) {
            LOG.log(Level.WARNING, "STATIC_DIR " + abs + " not found: serving the API only (build web/ first)");
            return;
        }
        Static files = Static.serve("/", abs).spaFallback("index.html");
        app.use((req, res, next) -> {
            String p = req.path();
            if (p.equals("/api") || p.startsWith("/api/") || p.startsWith("/_jolt/")) {
                next.run();
                return;
            }
            if ("GET".equals(req.method()) || "HEAD".equals(req.method())) {
                res.header("Cache-Control", p.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
            }
            files.handle(req, res, next);
        });
    }

    private static void createParent(String dbUrl) {
        String prefix = "jdbc:sqlite:";
        if (!dbUrl.startsWith(prefix) || dbUrl.contains(":memory:")) {
            return;
        }
        String file = dbUrl.substring(prefix.length());
        int q = file.indexOf('?');
        if (q >= 0) {
            file = file.substring(0, q);
        }
        Path parent = Path.of(file).toAbsolutePath().getParent();
        if (parent != null) {
            try {
                Files.createDirectories(parent);
            } catch (IOException e) {
                throw new UncheckedIOException(e);
            }
        }
    }

    public static void main(String[] args) {
        AppConfig config = AppConfig.load();
        LOG.log(Level.INFO, "Starting with " + config);
        Booted booted = build(config, JoltConfig.fromEnv(), Clock.systemUTC());
        Server server = booted.app().listen(config.port()).closeOnShutdown();
        LOG.log(Level.INFO, "Nestly listening on port " + server.port());
    }
}
