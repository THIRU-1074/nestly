package dev.thiru.nestly.features.members;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.auth.Accounts;
import dev.thiru.nestly.features.auth.Devices;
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
import java.util.regex.Pattern;

/**
 * Members of a PG. PII (phone, email, address, ID proof) is returned only by the /manage routes
 * (owner/manager) and by /me/profile (the member's own record). GET /members returns
 * {@link dev.thiru.nestly.core.MemberPublic}, which has no PII fields at all.
 */
public final class MemberRoutes {
    private static final Pattern PHONE = Pattern.compile("[+0-9 ]{8,16}");

    public record MemberPii(
            String phone, String email, String homeAddress, String emergencyContact, String idProofType, String idProofNumber) {}

    /** Mirrors MemberAdmin in types.ts. */
    public record MemberAdmin(
            long id, String memberCode, String displayName, String role, String room, String fullName,
            String status, int monthlyRent, String joinedOn, String deviceLabel, MemberPii pii) {}

    public record CreateReq(
            String fullName, String displayName, String role, String phone, String email, String homeAddress,
            String emergencyContact, String idProofType, String idProofNumber, Integer monthlyRent, Long roomId,
            String status) {}

    public record CreateRes(MemberAdmin member, String inviteCode) {}

    public record InviteRes(String inviteCode) {}

    public record ProfileReq(String displayName) {}

    public record PasswordReq(String current, String next) {}

    private static final String ADMIN_SELECT =
            "SELECT m.id, m.member_code, m.display_name, m.role,"
                    + " (SELECT r.label FROM allotments a JOIN rooms r ON r.id = a.room_id WHERE a.member_id = m.id AND a.to_date IS NULL) AS room,"
                    + " m.full_name, m.status, m.monthly_rent, m.joined_on,"
                    + " (SELECT d.label FROM devices d WHERE d.member_id = m.id AND d.status = 'ACTIVE') AS device,"
                    + " COALESCE(p.phone,''), COALESCE(p.email,''), COALESCE(p.home_address,''), COALESCE(p.emergency_contact,''),"
                    + " COALESCE(p.id_proof_type,''), COALESCE(p.id_proof_number,'')"
                    + " FROM members m LEFT JOIN member_pii p ON p.member_id = m.id";

    private static MemberAdmin mapAdmin(ResultSet rs) throws SQLException {
        return new MemberAdmin(
                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                rs.getString(6), rs.getString(7), rs.getInt(8), rs.getString(9), rs.getString(10),
                new MemberPii(rs.getString(11), rs.getString(12), rs.getString(13), rs.getString(14), rs.getString(15), rs.getString(16)));
    }

    private final Deps deps;
    private final Pgs pgs;
    private final Rooms rooms;
    private final Devices devices;
    private final Accounts accounts;

    public MemberRoutes(Deps deps, Pgs pgs, Rooms rooms, Devices devices, Accounts accounts) {
        this.deps = deps;
        this.pgs = pgs;
        this.rooms = rooms;
        this.devices = devices;
        this.accounts = accounts;
    }

    public MemberAdmin admin(Sql sql, long pgId, long memberId) {
        return sql.queryOne(ADMIN_SELECT + " WHERE m.pg_id = ? AND m.id = ?", MemberRoutes::mapAdmin, pgId, memberId)
                .orElseThrow(() -> ApiError.notFound("Member"));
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
                    MemberRoutes::mapAdmin, ctx.pgId());
            res.json(all);
        });

        r.post("/manage/members", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            CreateReq in = Http.body(req, CreateReq.class);
            String role = in.role() == null ? "RESIDENT" : in.role();
            Http.Validation v = Http.Validation.start()
                    .notBlank("fullName", in.fullName())
                    .check(List.of("RESIDENT", "PG_MANAGER", "KITCHEN_STAFF").contains(role), "role", "must be RESIDENT, PG_MANAGER or KITCHEN_STAFF")
                    .matches("phone", Http.trim(in.phone()), PHONE, "must be a phone number");
            validateFields(v, in);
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
                sql.update(
                        "INSERT INTO member_pii (member_id, pg_id, phone, email, home_address, emergency_contact, id_proof_type, id_proof_number)"
                                + " VALUES (?,?,?,?,?,?,?,?)",
                        id, ctx.pgId(), Http.trim(in.phone()), Http.trim(in.email()), Http.trim(in.homeAddress()),
                        Http.trim(in.emergencyContact()), Http.trim(in.idProofType()), Http.trim(in.idProofNumber()));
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
                validateFields(v, in);
                if (in.phone() != null) {
                    v.matches("phone", Http.trim(in.phone()), PHONE, "must be a phone number");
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
                sql.update(
                        "UPDATE member_pii SET phone = COALESCE(?, phone), email = COALESCE(?, email), home_address = COALESCE(?, home_address),"
                                + " emergency_contact = COALESCE(?, emergency_contact), id_proof_type = COALESCE(?, id_proof_type),"
                                + " id_proof_number = COALESCE(?, id_proof_number) WHERE member_id = ? AND pg_id = ?",
                        trimOrNull(in.phone()), trimOrNull(in.email()), trimOrNull(in.homeAddress()),
                        trimOrNull(in.emergencyContact()), trimOrNull(in.idProofType()), trimOrNull(in.idProofNumber()),
                        id, ctx.pgId());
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
            Http.Validation.start().minLen("next", in.next(), 8).maxLen("next", in.next(), 128).validate();
            String hash = deps.db().queryOne("SELECT password_hash FROM members WHERE id = ?", rs -> rs.getString(1), ctx.memberId()).orElse(null);
            if (hash == null || in.current() == null || !PasswordHasher.verify(in.current(), hash)) {
                throw new ApiError(422, null, "Validation failed", java.util.Map.of("current", "is not your current password"));
            }
            deps.db().update("UPDATE members SET password_hash = ? WHERE id = ?", PasswordHasher.hash(in.next()), ctx.memberId());
            res.status(204).send(new byte[0]);
        });
    }

    /** Length and range limits shared by create and PATCH (absent fields pass). */
    private static void validateFields(Http.Validation v, CreateReq in) {
        v.maxLen("fullName", in.fullName(), 80)
                .maxLen("displayName", in.displayName(), 40)
                .maxLen("email", in.email(), 120)
                .maxLen("homeAddress", in.homeAddress(), 300)
                .maxLen("emergencyContact", in.emergencyContact(), 120)
                .maxLen("idProofType", in.idProofType(), 40)
                .maxLen("idProofNumber", in.idProofNumber(), 40);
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

    private static String trimOrNull(String s) {
        return s == null ? null : s.strip();
    }
}
