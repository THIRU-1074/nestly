package dev.thiru.nestly.features.auth;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.crypto.E2e;
import dev.thiru.nestly.features.keys.Keys;
import dev.thiru.nestly.features.pg.PgSettings;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Request;
import in.jolt.Response;
import in.jolt.Router;
import in.jolt.auth.PasswordHasher;
import in.jolt.auth.RefreshTokens;
import in.jolt.db.DbException;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Sign-in with device binding. Every PG member signs in with password + a {@link DeviceProof};
 * the platform admin with email + password only. Access tokens live 15 minutes in the browser's
 * memory; the rotating refresh token is an HttpOnly cookie scoped to /api/auth.
 */
public final class AuthRoutes {
    static final String COOKIE = "nestly_rt";
    static final Duration REFRESH_TTL = Duration.ofDays(30);
    static final Duration INVITE_TTL = Duration.ofDays(14);
    private static final Pattern PG_CODE = Pattern.compile("[A-Z]{2,5}");
    // Verifying against a fixed hash when the account does not exist keeps timing uniform.
    private static final String DUMMY_HASH = PasswordHasher.hash("not-a-real-password-" + Codes.randomHex(8));

    /** New passwords also protect the member's private key against offline guessing, hence 10. */
    public static final int MIN_PASSWORD = 10;

    /**
     * {@code memberKey} is the member's password-wrapped key, sent only on a password sign-in so the
     * browser can unwrap it right away (null on refresh, for the platform admin, or for a member who
     * has no key yet: the browser then creates one).
     */
    public record AuthRes(String accessToken, Accounts.Me me, Keys.MemberKey memberKey) {}

    public record LoginReq(String loginId, String password, DeviceProof device) {}

    public record JoinReq(String inviteCode, String password, String displayName, DeviceProof device, Keys.NewMemberKey memberKey) {}

    /** ownerPhone / ownerEmail are refused: they arrive encrypted inside ownerPii. */
    public record SignupReq(
            String pgName, String pgCode, String ownerName, String ownerPhone, String ownerEmail, String password, DeviceProof device,
            Keys.NewMemberKey memberKey, Keys.NewPgKey pgKey, Keys.SealedPiiReq ownerPii) {}

    private final Deps deps;
    private final Challenges challenges;
    private final Devices devices;
    private final RefreshTokens tokens;
    private final Accounts accounts;
    private final Pgs pgs;
    private final Keys keys;
    private final boolean forceSecureCookie;

    /**
     * @param forceSecureCookie COOKIE_SECURE: always mark the refresh cookie Secure, even when the
     *     request does not look like https (e.g. TRUST_PROXY not set behind a TLS proxy)
     */
    public AuthRoutes(
            Deps deps, Challenges challenges, Devices devices, RefreshTokens tokens, Accounts accounts, Pgs pgs, Keys keys,
            boolean forceSecureCookie) {
        this.forceSecureCookie = forceSecureCookie;
        this.deps = deps;
        this.challenges = challenges;
        this.devices = devices;
        this.tokens = tokens;
        this.accounts = accounts;
        this.pgs = pgs;
        this.keys = keys;
    }

    public void register(Router r) {
        r.post("/auth/challenge", (req, res) -> res.json(challenges.issue()));
        r.post("/auth/login", this::login);
        r.post("/auth/join", this::join);
        r.post("/public/signup", this::signup);
        r.post("/auth/refresh", this::refresh);
        r.post("/auth/logout", (req, res) -> {
            String rt = req.cookie(COOKIE);
            if (rt != null && !rt.isEmpty()) {
                try {
                    tokens.revoke(rt);
                } catch (RuntimeException ignored) {
                    // already gone
                }
            }
            clearCookie(req, res);
            res.status(204).send(new byte[0]);
        });
        r.get("/me", (req, res) -> res.json(accounts.me(deps.db(), Ctx.of(req))));
    }

    private void login(Request req, Response res) {
        LoginReq in = Http.body(req, LoginReq.class);
        String loginId = Http.trim(in.loginId());
        String password = in.password() == null ? "" : in.password();
        if (loginId.isEmpty() || password.isEmpty()) {
            throw new ApiError(401, "BAD_CREDENTIALS", "Wrong login ID or password");
        }
        if (loginId.contains("@")) {
            record Admin(long id, String hash) {}
            Optional<Admin> admin = deps.db().queryOne(
                    "SELECT id, password_hash FROM platform_admins WHERE email = ?",
                    rs -> new Admin(rs.getLong(1), rs.getString(2)),
                    loginId);
            boolean ok = PasswordHasher.verify(password, admin.map(Admin::hash).orElse(DUMMY_HASH));
            if (admin.isEmpty() || !ok) {
                throw new ApiError(401, "BAD_CREDENTIALS", "Wrong login ID or password");
            }
            issue(req, res, "P:" + admin.get().id(), 200, null);
            return;
        }
        Optional<Accounts.Login> member = accounts.findLogin(deps.db(), loginId);
        boolean ok = PasswordHasher.verify(password, member.map(Accounts.Login::passwordHash).filter(h -> h != null).orElse(DUMMY_HASH));
        if (member.isEmpty() || member.get().passwordHash() == null || !ok) {
            throw new ApiError(401, "BAD_CREDENTIALS", "Wrong login ID or password");
        }
        Accounts.Login m = member.get();
        if ("INVITED".equals(m.status())) {
            throw new ApiError(403, "ACCOUNT_INACTIVE", "Activate your account with the invite code first");
        }
        if (!"ACTIVE".equals(m.status())) {
            throw new ApiError(403, "ACCOUNT_INACTIVE", "This account is deactivated. Contact your PG manager.");
        }
        if (!"ACTIVE".equals(m.pgStatus())) {
            throw new ApiError(403, "PG_SUSPENDED", "This PG is suspended on Nestly");
        }
        if (in.device() == null) {
            throw new ApiError(400, null, "This device must be identified to sign in");
        }
        DeviceProof.Verified key = in.device().verify(challenges);
        Devices.Binding b = devices.bind(m.pgId(), m.id(), key);
        switch (b) {
            case Devices.Binding.Active a -> issue(req, res, "M:" + m.id(), 200, keys.memberKey(deps.db(), m.id()).orElse(null));
            case Devices.Binding.Pending p -> throw new ApiError(
                    403, "DEVICE_PENDING",
                    "This device (" + p.label() + ") is waiting for approval. Ask your "
                            + approverName(m.role()) + " to approve it.");
            case Devices.Binding.Rejected x -> throw new ApiError(
                    403, "DEVICE_REJECTED", "This device was rejected. Contact your " + approverName(m.role()) + ".");
        }
    }

    private static String approverName(String role) {
        return switch (role) {
            case "PG_OWNER" -> "Nestly platform admin";
            case "PG_MANAGER" -> "PG owner";
            default -> "PG manager or owner";
        };
    }

    private void join(Request req, Response res) {
        JoinReq in = Http.body(req, JoinReq.class);
        Http.Validation v = Http.Validation.start()
                .notBlank("inviteCode", in.inviteCode())
                .minLen("password", in.password(), MIN_PASSWORD)
                .maxLen("password", in.password(), 128)
                .maxLen("displayName", in.displayName(), 40)
                .check(in.device() != null, "device", "is required");
        Keys.checkNewMemberKey(v, "memberKey", in.memberKey());
        v.validate();
        DeviceProof.Verified key = in.device().verify(challenges);
        String hash = Codes.sha256Hex(in.inviteCode().strip().toUpperCase());
        long memberId = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
            record Inv(long id, long pgId, String status, String expires, String pgStatus) {}
            Inv inv = sql.queryOne(
                            "SELECT m.id, m.pg_id, m.status, m.invite_expires_at, p.status FROM members m JOIN pgs p ON p.id = m.pg_id WHERE m.invite_hash = ?",
                            rs -> new Inv(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4), rs.getString(5)),
                            hash)
                    .orElseThrow(() -> new ApiError(400, "INVALID_INVITE", "This invite code is not valid"));
            if (inv.expires() != null && Instant.parse(inv.expires()).isBefore(deps.now())) {
                throw new ApiError(400, "INVALID_INVITE", "This invite code has expired. Ask for a new one.");
            }
            if (!"INVITED".equals(inv.status())) {
                // Deactivated (or already active) members cannot be brought back by a stale code.
                throw new ApiError(400, "INVALID_INVITE", "This invite code is not valid");
            }
            if (!"ACTIVE".equals(inv.pgStatus())) {
                throw new ApiError(403, "PG_SUSPENDED", "This PG is suspended on Nestly");
            }
            String display = Http.trim(in.displayName());
            sql.update(
                    "UPDATE members SET password_hash = ?, status = 'ACTIVE', invite_hash = NULL, invite_expires_at = NULL,"
                            + " joined_on = COALESCE(joined_on, ?), display_name = CASE WHEN ? = '' THEN display_name ELSE ? END WHERE id = ?",
                    PasswordHasher.hash(in.password()), deps.today().toString(), display, display, inv.id());
            devices.bindFresh(sql, inv.pgId(), inv.id(), key);
            // The browser made this key pair and wrapped it with the password; it replaces any old key.
            keys.putMemberKey(sql, inv.pgId(), inv.id(), in.memberKey());
            deps.audit().log(sql, inv.pgId(), inv.id(), "MEMBER_JOINED", key.label());
            return inv.id();
        });
        devices.endSessions(memberId);
        issue(req, res, "M:" + memberId, 200, null);
    }

    private void signup(Request req, Response res) {
        SignupReq in = Http.body(req, SignupReq.class);
        String code = Http.trim(in.pgCode()).toUpperCase();
        Http.Validation v = Http.Validation.start()
                .notBlank("pgName", in.pgName())
                .maxLen("pgName", in.pgName(), 80)
                .matches("pgCode", code, PG_CODE, "must be 2-5 letters")
                .notBlank("ownerName", in.ownerName())
                .maxLen("ownerName", in.ownerName(), 80)
                .minLen("password", in.password(), MIN_PASSWORD)
                .maxLen("password", in.password(), 128)
                .check(in.device() != null, "device", "is required");
        Keys.rejectPlaintextPii(v, Keys.fields("ownerPhone", in.ownerPhone(), "ownerEmail", in.ownerEmail()));
        Keys.checkNewMemberKey(v, "memberKey", in.memberKey());
        String ownerKeyId = in.memberKey() != null && E2e.validPublicKey(in.memberKey().publicKey())
                ? E2e.keyId(in.memberKey().publicKey()) : "";
        Keys.checkNewPgKey(v, "pgKey", in.pgKey(), ownerKeyId);
        if (in.ownerPii() != null) {
            String pgKeyId = in.pgKey() != null && E2e.validPublicKey(in.pgKey().publicKey()) ? E2e.keyId(in.pgKey().publicKey()) : "";
            Keys.checkSealedPii(v, "ownerPii", in.ownerPii(), pgKeyId, ownerKeyId);
        }
        v.validate();
        DeviceProof.Verified key = in.device().verify(challenges);
        long memberId;
        try {
            memberId = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                String now = deps.nowText();
                String name = in.pgName().strip();
                long pgId = sql.insert(
                                "INSERT INTO pgs (code, name, accent, city, settings, created_at) VALUES (?,?,?,?,?,?)",
                                code, name, "#0F766E", "", deps.toJson(PgSettings.defaults(name, "#0F766E", "")), now)
                        .orElseThrow();
                pgs.bootstrap(sql, pgId);
                String memberCode = pgs.nextMemberCode(sql, pgId);
                String owner = in.ownerName().strip();
                long id = sql.insert(
                                "INSERT INTO members (pg_id, member_code, full_name, display_name, role, status, password_hash, joined_on, created_at)"
                                        + " VALUES (?,?,?,?,'PG_OWNER','ACTIVE',?,?,?)",
                                pgId, memberCode, owner, owner.split(" ")[0], PasswordHasher.hash(in.password()), deps.today().toString(), now)
                        .orElseThrow();
                keys.putMemberKey(sql, pgId, id, in.memberKey());
                keys.createPgKey(sql, pgId, id, ownerKeyId, in.pgKey());
                if (in.ownerPii() != null) {
                    keys.putPii(sql, pgId, id, in.ownerPii());
                }
                devices.bindFresh(sql, pgId, id, key);
                deps.audit().log(sql, pgId, id, "PG_CREATED", name + " (" + code + ")");
                return id;
            });
        } catch (DbException e) {
            if (Codes.isUniqueViolation(e)) {
                throw new ApiError(409, "CONFLICT", "The PG code " + code + " is taken; pick another");
            }
            throw e;
        }
        issue(req, res, "M:" + memberId, 201, null);
    }

    private void refresh(Request req, Response res) {
        String rt = req.cookie(COOKIE);
        if (rt == null || rt.isEmpty()) {
            throw new ApiError(401, null, "No session");
        }
        RefreshTokens.Pair pair;
        try {
            pair = tokens.refresh(rt);
        } catch (RuntimeException e) {
            clearCookie(req, res);
            throw e instanceof ApiError ? e : new ApiError(401, null, "Session expired");
        }
        setCookie(req, res, pair.refreshToken());
        String sub = subjectOf(pair.accessToken());
        res.json(new AuthRes(pair.accessToken(), accounts.me(deps.db(), accounts.ctxFor(deps.db(), sub)), null));
    }

    private void issue(Request req, Response res, String subject, int status, Keys.MemberKey memberKey) {
        RefreshTokens.Pair pair = tokens.issue(subject);
        setCookie(req, res, pair.refreshToken());
        Sql sql = deps.db();
        res.status(status).json(new AuthRes(pair.accessToken(), accounts.me(sql, accounts.ctxFor(sql, subject)), memberKey));
    }

    private void setCookie(Request req, Response res, String value) {
        res.cookie(COOKIE, value, attrs(req, REFRESH_TTL.toSeconds()));
    }

    private void clearCookie(Request req, Response res) {
        res.cookie(COOKIE, "", attrs(req, 0));
    }

    /**
     * Secure when COOKIE_SECURE is set, or when the request is https: directly, or as reported by a
     * trusted proxy (Jolt only applies X-Forwarded-Proto from TRUST_PROXY peers).
     */
    private String attrs(Request req, long maxAge) {
        boolean https = forceSecureCookie || "https".equalsIgnoreCase(req.scheme());
        return "Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=" + maxAge + (https ? "; Secure" : "");
    }

    /** The subject of a JWT we just signed (payload is trusted: it came from our own signer). */
    @SuppressWarnings("unchecked")
    private String subjectOf(String jwt) {
        String payload = jwt.split("\\.")[1];
        byte[] json = Base64.getUrlDecoder().decode(payload);
        Map<String, Object> m = deps.json().read(json, Map.class);
        return String.valueOf(m.get("sub"));
    }

    static byte[] utf8(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }
}
