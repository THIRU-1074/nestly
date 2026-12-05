package dev.thiru.nestly.features.members;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.crypto.E2e;
import dev.thiru.nestly.crypto.E2e.KeyWrap;
import dev.thiru.nestly.crypto.E2e.PasswordWrap;
import dev.thiru.nestly.features.auth.Accounts;
import dev.thiru.nestly.features.auth.Devices;
import dev.thiru.nestly.features.keys.Keys;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.features.rooms.Rooms;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import dev.thiru.nestly.web.Role;
import in.jolt.Router;
import in.jolt.auth.PasswordHasher;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;

/**
 * Members of a PG. PII (phone, email, address, emergency contact, ID proof) is encrypted in the
 * browser and stored only as a sealed blob wrapped to the PG key and to the member's own key: the
 * server can neither read nor validate it (format checks happen in the browser; the server keeps
 * size limits) and refuses requests that carry plaintext PII fields. The sealed blob is returned
 * only by the /manage routes (owner/manager) and by /me/profile (the member's own record). GET
 * /members returns {@link dev.thiru.nestly.core.MemberPublic}, which has no PII at all.
 */
public final class MemberRoutes {

    /**
     * Mirrors MemberAdmin in types.ts. {@code pii} is the encrypted record (null when none was
     * entered); {@code key} is the member's current public key (null before they first join), so an
     * admin's browser can also wrap edited PII to the member.
     */
    public record MemberAdmin(
            long id, String memberCode, String displayName, String role, String room, String fullName,
            String status, int monthlyRent, String joinedOn, String deviceLabel, Keys.SealedPii pii, Keys.PublicKeyRef key) {}

    /** The plaintext PII fields exist only so a request that still sends them is refused (422). */
    public record CreateReq(
            String fullName, String displayName, String role, String phone, String email, String homeAddress,
            String emergencyContact, String idProofType, String idProofNumber, Integer monthlyRent, Long roomId,
            String status, Keys.SealedPiiReq pii) {}

    public record CreateRes(MemberAdmin member, String inviteCode) {}

    public record InviteRes(String inviteCode) {}

    public record ProfileReq(String displayName) {}

    /** {@code privateWrap}: the member's private key re-wrapped under {@code next} by the browser. */
    public record PasswordReq(String current, String next, PasswordWrap privateWrap) {}

    private static final String ADMIN_SELECT =
            "SELECT m.id, m.member_code, m.display_name, m.role,"
                    + " (SELECT r.label FROM allotments a JOIN rooms r ON r.id = a.room_id WHERE a.member_id = m.id AND a.to_date IS NULL) AS room,"
                    + " m.full_name, m.status, m.monthly_rent, m.joined_on,"
                    + " (SELECT d.label FROM devices d WHERE d.member_id = m.id AND d.status = 'ACTIVE') AS device,"
                    + " p.sealed, p.pg_wrap, p.member_wrap, k.key_id, k.public_key"
                    + " FROM members m LEFT JOIN member_pii p ON p.member_id = m.id LEFT JOIN member_keys k ON k.member_id = m.id";

    private MemberAdmin mapAdmin(ResultSet rs) throws SQLException {
        String sealed = rs.getString(11);
        String keyId = rs.getString(14);
        return new MemberAdmin(
                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                rs.getString(6), rs.getString(7), rs.getInt(8), rs.getString(9), rs.getString(10),
                sealed == null ? null : piiOf(rs, sealed),
                keyId == null ? null : new Keys.PublicKeyRef(keyId, rs.getString(15)));
    }

    private Keys.SealedPii piiOf(ResultSet rs, String sealed) throws SQLException {
        java.util.List<KeyWrap> wraps = new java.util.ArrayList<>();
        wraps.add(deps.fromJson(rs.getString(12), KeyWrap.class));
        String mw = rs.getString(13);
        if (mw != null) {
            wraps.add(deps.fromJson(mw, KeyWrap.class));
        }
        return new Keys.SealedPii(deps.fromJson(sealed, E2e.Sealed.class), wraps);
    }

    private final Deps deps;
    private final Pgs pgs;
    private final Rooms rooms;
    private final Devices devices;
    private final Accounts accounts;
    private final Keys keys;

    public MemberRoutes(Deps deps, Pgs pgs, Rooms rooms, Devices devices, Accounts accounts, Keys keys) {
        this.deps = deps;
        this.pgs = pgs;
        this.rooms = rooms;
        this.devices = devices;
        this.accounts = accounts;
        this.keys = keys;
    }

    public MemberAdmin admin(Sql sql, long pgId, long memberId) {
        return sql.queryOne(ADMIN_SELECT + " WHERE m.pg_id = ? AND m.id = ?", this::mapAdmin, pgId, memberId)
                .orElseThrow(() -> ApiError.notFound("Member"));
    }

    private static void rejectPlaintext(Http.Validation v, CreateReq in) {
        Keys.rejectPlaintextPii(v, Keys.fields(
                "phone", in.phone(), "email", in.email(), "homeAddress", in.homeAddress(),
                "emergencyContact", in.emergencyContact(), "idProofType", in.idProofType(), "idProofNumber", in.idProofNumber()));
    }

    /** Validates encrypted PII against the PG key and the member's current key (if any). */
    private void checkPii(Sql sql, Http.Validation v, long pgId, Long memberId, Keys.SealedPiiReq pii) {
        Keys.PublicKeyRef pg = keys.pgKey(sql, pgId)
                .orElseThrow(() -> ApiError.conflict("INVALID_STATE", "Set up your PG's encryption key first (Settings, Security)"));
        String memberKeyId = memberId == null ? null : keys.memberPublicKey(sql, pgId, memberId).map(Keys.PublicKeyRef::keyId).orElse(null);
        Keys.checkSealedPii(v, "pii", pii, pg.keyId(), memberKeyId);
    }

    public void register(Router r) {
        r.get("/members", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(deps.members().active(deps.db(), ctx.pgId()));
        });

        r.get("/manage/members", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            List<MemberAdmin> all = deps.db().query(
                    ADMIN_SELECT + " WHERE m.pg_id = ? ORDER BY m.status = 'INACTIVE', m.display_name COLLATE NOCASE",
                    this::mapAdmin, ctx.pgId());
            res.json(all);
        });

        r.post("/manage/members", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            CreateReq in = Http.body(req, CreateReq.class);
            String role = in.role() == null ? "RESIDENT" : in.role();
            Http.Validation v = Http.Validation.start()
                    .notBlank("fullName", in.fullName())
                    .check(List.of("RESIDENT", "PG_MANAGER", "KITCHEN_STAFF").contains(role), "role", "must be RESIDENT, PG_MANAGER or KITCHEN_STAFF");
            rejectPlaintext(v, in);
            validateFields(v, in);
            if (in.pii() != null) {
                // A new member has no key yet: the PII is wrapped to the PG key only for now.
                checkPii(deps.db(), v, ctx.pgId(), null, in.pii());
                v.check(in.pii().memberWrap() == null, "pii.memberWrap", "a new member has no key yet");
            }
            v.validate();
            if (role.equals("PG_MANAGER") && ctx.role() != Role.PG_OWNER) {
                throw ApiError.forbidden("Only the PG owner can add a manager");
            }
            String code = Codes.random(8);
            CreateRes out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                String memberCode = pgs.nextMemberCode(sql, ctx.pgId());
                String full = in.fullName().strip();
                String display = Http.trim(in.displayName()).isEmpty() ? full.split(" ")[0] : Http.trim(in.displayName());
                long id = sql.insert(
                                "INSERT INTO members (pg_id, member_code, full_name, display_name, role, status, invite_hash, invite_expires_at, monthly_rent, created_at)"
                                        + " VALUES (?,?,?,?,?,'INVITED',?,?,?,?)",
                                ctx.pgId(), memberCode, full, display, role, Codes.sha256Hex(code),
                                deps.now().plus(dev.thiru.nestly.features.auth.Invites.TTL).toString(),
                                in.monthlyRent() == null ? 0 : in.monthlyRent(), deps.nowText())
                        .orElseThrow();
                if (in.pii() != null) {
                    keys.putPii(sql, ctx.pgId(), id, in.pii());
                }
                if (in.roomId() != null && in.roomId() > 0) {
                    rooms.allot(sql, ctx, id, in.roomId());
                }
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "MEMBER_CREATED", memberCode + " " + role);
                return new CreateRes(admin(sql, ctx.pgId(), id), code);
            });
            res.status(201).json(out);
        });

        r.patch("/manage/members/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            CreateReq in = Http.body(req, CreateReq.class);
            MemberAdmin out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                MemberAdmin cur = admin(sql, ctx.pgId(), id);
                guardEdit(ctx, cur);
                if (id == ctx.memberId() && in.monthlyRent() != null && in.monthlyRent() != cur.monthlyRent()) {
                    throw ApiError.forbidden("You cannot change your own rent");
                }
                Http.Validation v = Http.Validation.start();
                rejectPlaintext(v, in);
                validateFields(v, in);
                if (in.pii() != null) {
                    checkPii(sql, v, ctx.pgId(), id, in.pii());
                }
                boolean statusChange = in.status() != null && !in.status().equals(cur.status());
                if (in.status() != null) {
                    v.check(in.status().equals("ACTIVE") || in.status().equals("INACTIVE"), "status", "must be ACTIVE or INACTIVE");
                    v.check(id != ctx.memberId(), "status", "you cannot change your own status");
                }
                if (statusChange && in.status().equals("ACTIVE") && !cur.status().equals("INVITED")) {
                    boolean joined = sql.queryOne("SELECT password_hash IS NOT NULL FROM members WHERE id = ?",
                                    rs -> rs.getBoolean(1), id)
                            .orElse(false);
                    v.check(joined, "status", "this member never joined; send a new invite instead");
                }
                if (in.role() != null && !in.role().equals(cur.role())) {
                    v.check(ctx.role() == Role.PG_OWNER && !cur.role().equals("PG_OWNER")
                                    && List.of("RESIDENT", "PG_MANAGER", "KITCHEN_STAFF").contains(in.role()),
                            "role", "only the owner can change roles");
                }
                v.validate();
                sql.update(
                        "UPDATE members SET full_name = COALESCE(?, full_name), display_name = COALESCE(?, display_name),"
                                + " monthly_rent = COALESCE(?, monthly_rent), role = COALESCE(?, role) WHERE id = ? AND pg_id = ?",
                        blankToNull(in.fullName()), blankToNull(in.displayName()), in.monthlyRent(),
                        in.role(), id, ctx.pgId());
                // INVITED -> ACTIVE happens only by joining; INVITED -> INACTIVE withdraws the invite.
                boolean invitedToActive = cur.status().equals("INVITED") && "ACTIVE".equals(in.status());
                if (statusChange && !invitedToActive) {
                    sql.update("UPDATE members SET status = ? WHERE id = ? AND pg_id = ?", in.status(), id, ctx.pgId());
                    if (in.status().equals("INACTIVE")) {
                        if (cur.status().equals("INVITED")) {
                            sql.update("UPDATE members SET invite_hash = NULL, invite_expires_at = NULL WHERE id = ? AND pg_id = ?",
                                    id, ctx.pgId());
                        }
                        rooms.vacate(sql, ctx, id);
                    }
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "MEMBER_" + in.status(), cur.memberCode());
                }
                // PG-key access follows the role: deactivation or a demotion ends it (no key rotation in v1).
                String newRole = in.role() == null ? cur.role() : in.role();
                if ("INACTIVE".equals(in.status()) || !List.of("PG_OWNER", "PG_MANAGER").contains(newRole)) {
                    keys.revokeGrant(sql, ctx.pgId(), id);
                }
                if (in.pii() != null) {
                    keys.putPii(sql, ctx.pgId(), id, in.pii());
                }
                return admin(sql, ctx.pgId(), id);
            });
            if ("INACTIVE".equals(in.status())) {
                devices.endSessions(id);
            }
            res.json(out);
        });

        r.post("/manage/members/:id/invite", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            String code = Codes.random(8);
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                MemberAdmin cur = admin(sql, ctx.pgId(), id);
                guardEdit(ctx, cur);
                if (id == ctx.memberId()) {
                    throw ApiError.forbidden("You cannot re-invite yourself");
                }
                // A new invite replaces the password and devices: the member re-joins from scratch.
                sql.update(
                        "UPDATE members SET status = 'INVITED', password_hash = NULL, invite_hash = ?, invite_expires_at = ? WHERE id = ? AND pg_id = ?",
                        Codes.sha256Hex(code), deps.now().plus(dev.thiru.nestly.features.auth.Invites.TTL).toString(), id, ctx.pgId());
                devices.reset(sql, ctx.pgId(), ctx.memberId(), id);
                // The old password wrapped their key; it is gone, so the next join makes a new key.
                keys.forgetMemberKey(sql, ctx.pgId(), id);
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "INVITE_ISSUED", cur.memberCode());
                return null;
            });
            devices.endSessions(id);
            res.json(new InviteRes(code));
        });

        r.post("/manage/members/:id/reset-device", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            if (id == ctx.memberId()) {
                // A self-reset would let the next sign-in bind any device without approval.
                throw ApiError.forbidden("You cannot reset your own device; ask your approver");
            }
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                MemberAdmin cur = admin(sql, ctx.pgId(), id);
                guardEdit(ctx, cur);
                if (cur.role().equals("PG_OWNER")) {
                    throw ApiError.forbidden("An owner's device is managed by the platform admin");
                }
                devices.reset(sql, ctx.pgId(), ctx.memberId(), id);
                return null;
            });
            devices.endSessions(id);
            res.status(204).send(new byte[0]);
        });

        r.get("/me/profile", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(admin(deps.db(), ctx.pgId(), ctx.memberId()));
        });

        r.patch("/me/profile", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            ProfileReq in = Http.body(req, ProfileReq.class);
            Http.Validation.start().notBlank("displayName", in.displayName()).maxLen("displayName", in.displayName(), 40).validate();
            deps.db().update("UPDATE members SET display_name = ? WHERE id = ? AND pg_id = ?", in.displayName().strip(), ctx.memberId(), ctx.pgId());
            res.json(accounts.me(deps.db(), ctx));
        });

        r.post("/me/password", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            PasswordReq in = Http.body(req, PasswordReq.class);
            boolean hasKey = keys.memberKey(deps.db(), ctx.memberId()).isPresent();
            Http.Validation.start()
                    .minLen("next", in.next(), dev.thiru.nestly.features.auth.AuthRoutes.MIN_PASSWORD)
                    .maxLen("next", in.next(), 128)
                    .check(!hasKey || E2e.validPasswordWrap(in.privateWrap()), "privateWrap",
                            "your browser must re-wrap your key with the new password")
                    .validate();
            String hash = deps.db().queryOne("SELECT password_hash FROM members WHERE id = ?", rs -> rs.getString(1), ctx.memberId()).orElse(null);
            if (hash == null || in.current() == null || !PasswordHasher.verify(in.current(), hash)) {
                throw new ApiError(422, null, "Validation failed", java.util.Map.of("current", "is not your current password"));
            }
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                sql.update("UPDATE members SET password_hash = ? WHERE id = ?", PasswordHasher.hash(in.next()), ctx.memberId());
                if (hasKey) {
                    keys.rewrapPrivate(sql, ctx.memberId(), in.privateWrap());
                }
                return null;
            });
            res.status(204).send(new byte[0]);
        });
    }

    /** Length and range limits shared by create and PATCH (absent fields pass). PII limits live in the browser. */
    private static void validateFields(Http.Validation v, CreateReq in) {
        v.maxLen("fullName", in.fullName(), 80)
                .maxLen("displayName", in.displayName(), 40);
        if (in.monthlyRent() != null) {
            v.range("monthlyRent", in.monthlyRent(), 0, 1_000_000);
        }
    }

    /** Managers may not edit the owner or other managers; nobody but the owner edits the owner. */
    private static void guardEdit(Ctx ctx, MemberAdmin target) {
        if (ctx.role() == Role.PG_MANAGER
                && (target.role().equals("PG_OWNER") || (target.role().equals("PG_MANAGER") && target.id() != ctx.memberId()))) {
            throw ApiError.forbidden("Managers cannot change the owner or other managers");
        }
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }
}
