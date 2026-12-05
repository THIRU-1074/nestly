package dev.thiru.nestly.features;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.thiru.nestly.crypto.E2e;
import in.jolt.test.JoltTest;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.PrivateKey;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * End-to-end encryption: the API refuses plaintext PII and unencrypted files, grants and key
 * maintenance are scoped to the PG and to owners/managers, the platform admin gets nothing that
 * opens, and after the demo seed plus real API use the SQLite file holds no demo PII or DM text.
 */
class EncryptionTest extends LaneBTest {
    static final String OWNER = "SRV-0001";
    static final String MANAGER = "SRV-0002";
    static final String KITCHEN = "SRV-0003";
    static final String ARJUN = "SRV-0004";
    static final String KARTHIK = "SRV-0005";
    static final String GRN_OWNER = "GRN-0001";
    static final byte[] PNG = LaneA.PNG;

    private JoltTest.Result upload(String who, byte[] ciphertext, String envelope) {
        String boundary = "nestlyBoundary7MA4YWxk";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"blob\"\r\n"
                + "Content-Type: application/octet-stream\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        out.writeBytes(ciphertext);
        if (envelope != null) {
            out.writeBytes(("\r\n--" + boundary + "\r\nContent-Disposition: form-data; name=\"envelope\"\r\n\r\n" + envelope)
                    .getBytes(StandardCharsets.UTF_8));
        }
        out.writeBytes(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        return t.as(tok(who), t.http().post("/api/files").header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .body(out.toByteArray())).send();
    }

    private JoltTest.Result signup(String code, Map<String, Object> extra) {
        Map<String, Object> body = new java.util.HashMap<>(Map.of(
                "pgName", "Crypto PG", "pgCode", code, "ownerName", "Kavya R", "password", "kavya-strong-pass",
                "device", t.proof("kavya-" + code)));
        body.putAll(extra);
        return t.http().post("/api/public/signup").header("Sec-Fetch-Site", "same-origin").json(body).send();
    }

    private Map<String, Object> newPgKey(KeyPair pg, String ownerSpki, String recoveryCode) {
        byte[] d = E2e.scalar(pg.getPrivate());
        return Map.of("publicKey", E2e.spki(pg.getPublic()),
                "recoveryWrap", E2e.passwordWrap(d, E2e.normalizeRecoveryCode(recoveryCode), new byte[16]),
                "ownerGrant", E2e.wrap(d, ownerSpki));
    }

    // ------------------------------------------------------------------ plaintext refused

    @Test
    void apiRejectsPlaintextPii() {
        Map<String, Object> e = errors(post(MANAGER, "/api/manage/members", Map.of(
                "fullName", "Plain Text", "role", "RESIDENT", "phone", "9876500000", "email", "p@example.org")));
        assertTrue(e.containsKey("phone") && e.containsKey("email"), e.toString());
        long arjun = dbMemberId(ARJUN);
        for (String field : List.of("phone", "email", "homeAddress", "emergencyContact", "idProofType", "idProofNumber")) {
            assertTrue(errors(patch(MANAGER, "/api/manage/members/" + arjun, Map.of(field, "x"))).containsKey(field), field);
        }
        // Signup: the owner's phone and email must arrive encrypted too.
        KeyPair pg = E2e.newKeyPair();
        Map<String, Object> err = errors(signup("PLN", Map.of("ownerPhone", "9000000000",
                "memberKey", t.newMemberKey("kavya", "kavya-strong-pass"), "pgKey", newPgKey(pg, t.publicOf("kavya"), "X"))));
        assertTrue(err.containsKey("ownerPhone"), err.toString());
        assertEquals(0, (int) t.deps().db().queryOne("SELECT COUNT(*) FROM pgs WHERE code = 'PLN'", rs -> rs.getInt(1)).orElseThrow());
    }

    @Test
    void signupStoresKeysAndEncryptedOwnerPii() {
        var memberKey = t.newMemberKey("kavya", "kavya-strong-pass");
        KeyPair pg = E2e.newKeyPair();
        String pgSpki = E2e.spki(pg.getPublic());
        var pii = t.sealPii(pgSpki, t.publicOf("kavya"), Map.of("phone", "+91 91234 56789", "email", "kavya@crypto.example"));
        // Missing keys, or a short password, are refused.
        assertTrue(errors(signup("CRY", Map.of("ownerPii", pii))).containsKey("memberKey.publicKey"));
        assertTrue(errors(signup("CRY", Map.of("password", "short-pw", "memberKey", memberKey,
                "pgKey", newPgKey(pg, t.publicOf("kavya"), "CODE")))).containsKey("password"));

        String recovery = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345";
        Map<String, Object> res = obj(signup("CRY", Map.of("memberKey", memberKey, "pgKey", newPgKey(pg, t.publicOf("kavya"), recovery),
                "ownerPii", pii)).status(201));
        String tok = (String) res.get("accessToken");
        Map<String, Object> status = t.as(tok, t.http().get("/api/keys/me")).expect(200).json(Map.class);
        assertEquals(E2e.keyId(pgSpki), map(status.get("pgKey")).get("keyId"));
        assertNotNull(status.get("grant"), "the owner holds the PG key from the start");
        // The grant opens with the owner's key and gives back the PG private key.
        E2e.KeyWrap grant = t.deps().fromJson(t.deps().toJson(status.get("grant")), E2e.KeyWrap.class);
        assertArrayEquals(E2e.scalar(pg.getPrivate()), E2e.unwrap(grant, t.keyOf("kavya")));
        // The recovery wrap opens with the recovery code (any case / separators).
        Map<String, Object> rec = t.as(tok, t.http().get("/api/keys/recovery")).expect(200).json(Map.class);
        E2e.PasswordWrap rw = t.deps().fromJson(t.deps().toJson(rec.get("recoveryWrap")), E2e.PasswordWrap.class);
        assertArrayEquals(E2e.scalar(pg.getPrivate()), E2e.passwordUnwrap(rw, E2e.normalizeRecoveryCode(recovery.toLowerCase())));
        Map<String, Object> profile = t.as(tok, t.http().get("/api/me/profile")).expect(200).json(Map.class);
        assertEquals("kavya@crypto.example", t.openPii(map(profile.get("pii")), t.keyOf("kavya")).get("email"));
        assertFalse(t.deps().toJson(profile).contains("91234"));
    }

    // ------------------------------------------------------------------ files

    @Test
    void filesStoreCiphertextOnly() {
        byte[] plain = ("{\"type\":\"image/png\"}" + "NESTLY-SECRET-FILE-MARKER").getBytes(StandardCharsets.UTF_8);
        Map<String, Object> f = t.sealFile(plain, t.pgPublicKey(ARJUN), t.memberPublicKey(ARJUN));
        byte[] ct = (byte[]) f.get("ciphertext");
        // Unencrypted uploads (no envelope, or a plain PNG with a garbage envelope) are refused.
        assertEquals(415, upload(ARJUN, PNG, null).status());
        assertEquals(415, upload(ARJUN, PNG, "{\"v\":1}").status());
        // An envelope that does not wrap the key to the PG key is refused, so admins can always open proofs.
        Map<String, Object> noPg = t.sealFile(plain, t.memberPublicKey(ARJUN));
        assertTrue(errors(upload(ARJUN, (byte[]) noPg.get("ciphertext"), (String) noPg.get("envelope"))).containsKey("envelope"));

        Map<String, Object> ref = obj(upload(ARJUN, ct, (String) f.get("envelope")).status(201));
        assertEquals(true, ref.get("encrypted"));
        long id = num(ref.get("id"));
        byte[] stored = t.deps().db().queryOne("SELECT data FROM files WHERE id = ?", rs -> rs.getBytes(1), id).orElseThrow();
        assertArrayEquals(ct, stored);
        assertFalse(new String(stored, StandardCharsets.ISO_8859_1).contains("NESTLY-SECRET"));

        // The uploader and admins get ciphertext + wraps; the manager opens it via the PG key.
        Map<String, Object> got = obj(get(MANAGER, "/api/files/" + id).status(200));
        assertArrayEquals(ct, E2e.unb64((String) got.get("data")));
        Map<String, Object> env = map(got.get("envelope"));
        PrivateKey pgKey = t.pgPrivate(MANAGER, t.unlock(MANAGER));
        byte[] fileKey = null;
        for (Object w : (List<?>) env.get("wraps")) {
            try {
                fileKey = E2e.unwrap(t.deps().fromJson(t.deps().toJson(w), E2e.KeyWrap.class), pgKey);
            } catch (RuntimeException notMine) {
                // the uploader's wrap
            }
        }
        assertNotNull(fileKey);
        assertArrayEquals(plain, E2e.open(fileKey, new E2e.Sealed(1, null, (String) env.get("iv"), (String) got.get("data"))));
        get(ARJUN, "/api/files/" + id).status(200);
        get(KARTHIK, "/api/files/" + id).status(404);
        get(GRN_OWNER, "/api/files/" + id).status(404);
    }

    // ------------------------------------------------------------------ grants + maintenance

    @Test
    void grantsAndMaintenanceAreScopedToPgAndRole() {
        // Owner adds a manager; the manager joins with a fresh key and waits for a grant.
        Map<String, Object> created = obj(post(OWNER, "/api/manage/members", Map.of("fullName", "Meena Manager", "role", "PG_MANAGER",
                "pii", t.sealPii(t.pgPublicKey(OWNER), null, Map.of("phone", "+91 95555 00001")))).status(201));
        long meena = num(map(created.get("member")).get("id"));
        String meenaTok = (String) t.http().post("/api/auth/join").header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("inviteCode", created.get("inviteCode"), "password", "meena-password", "device", t.proof("meena"),
                        "memberKey", t.newMemberKey("meena", "meena-password")))
                .expect(200).json(Map.class).get("accessToken");
        Map<String, Object> waiting = t.as(meenaTok, t.http().get("/api/keys/me")).expect(200).json(Map.class);
        assertNull(waiting.get("grant"));
        // Without a grant she cannot grant others or re-wrap PII, and her work list is empty.
        Map<String, Object> todo = t.as(meenaTok, t.http().get("/api/keys/maintenance")).expect(200).json(Map.class);
        assertTrue(maps(todo.get("grants")).isEmpty() && maps(todo.get("pii")).isEmpty());
        t.as(meenaTok, t.http().post("/api/keys/grants").json(Map.of("memberId", meena, "memberKeyId", "x", "wrap", Map.of())))
                .expect(403);

        // Residents, kitchen staff and the platform admin cannot touch grants.
        problem(post(ARJUN, "/api/keys/grants", Map.of("memberId", meena)), 403, "FORBIDDEN");
        problem(post(KITCHEN, "/api/keys/pii-wraps", Map.of("memberId", meena)), 403, "FORBIDDEN");
        problem(get(ARJUN, "/api/keys/overview"), 403, "FORBIDDEN");
        problem(get(MANAGER, "/api/keys/recovery"), 403, "FORBIDDEN");
        String admin = t.loginPlatformAdmin();
        t.as(admin, t.http().get("/api/keys/me")).expect(403);
        t.as(admin, t.http().get("/api/keys/maintenance")).expect(403);
        t.as(admin, t.http().post("/api/keys/grants").json(Map.of("memberId", meena))).expect(403);

        // The owner's maintenance lists Meena's pending grant (and nobody from another PG).
        Map<String, Object> ownerTodo = obj(get(OWNER, "/api/keys/maintenance").status(200));
        List<Map<String, Object>> grants = maps(ownerTodo.get("grants"));
        assertEquals(1, grants.size(), ownerTodo.toString());
        Map<String, Object> key = map(grants.get(0).get("key"));
        assertEquals(E2e.keyId(t.publicOf("meena")), key.get("keyId"));
        assertTrue(maps(obj(get(GRN_OWNER, "/api/keys/maintenance").status(200)).get("grants")).isEmpty());

        PrivateKey pg = t.pgPrivate(OWNER, t.unlock(OWNER));
        byte[] d = E2e.scalar(pg);
        // Cross-PG: the GRN owner cannot grant to an SRV member (404); a stale key id is 409; a wrong recipient 422.
        problem(post(GRN_OWNER, "/api/keys/grants", Map.of("memberId", meena, "memberKeyId", key.get("keyId"),
                "wrap", E2e.wrap(d, t.publicOf("meena")))), 404, "NOT_FOUND");
        problem(post(OWNER, "/api/keys/grants", Map.of("memberId", meena, "memberKeyId", "0".repeat(32),
                "wrap", E2e.wrap(d, t.publicOf("meena")))), 409, "CONFLICT");
        assertTrue(errors(post(OWNER, "/api/keys/grants", Map.of("memberId", meena, "memberKeyId", key.get("keyId"),
                "wrap", E2e.wrap(d, t.memberPublicKey(ARJUN))))).containsKey("wrap"));
        // Only owners and managers get the PG key.
        problem(post(OWNER, "/api/keys/grants", Map.of("memberId", dbMemberId(ARJUN), "memberKeyId",
                E2e.keyId(t.memberPublicKey(ARJUN)), "wrap", E2e.wrap(d, t.memberPublicKey(ARJUN)))), 409, "INVALID_STATE");

        post(OWNER, "/api/keys/grants", Map.of("memberId", meena, "memberKeyId", key.get("keyId"),
                "wrap", E2e.wrap(d, t.publicOf("meena")))).status(204);
        assertTrue(maps(obj(get(OWNER, "/api/keys/maintenance").status(200)).get("grants")).isEmpty());
        Map<String, Object> granted = t.as(meenaTok, t.http().get("/api/keys/me")).expect(200).json(Map.class);
        E2e.KeyWrap g = t.deps().fromJson(t.deps().toJson(granted.get("grant")), E2e.KeyWrap.class);
        PrivateKey meenaPg = E2e.privateKey(E2e.unwrap(g, t.keyOf("meena")));
        // Meena now reads every resident's PII.
        List<Map<String, Object>> members = t.as(meenaTok, t.http().get("/api/manage/members")).expect(200).json(List.class);
        Map<String, Object> arjun = members.stream().filter(m -> ARJUN.equals(m.get("memberCode"))).findFirst().orElseThrow();
        assertEquals("+91 9840000011", t.openPii(map(arjun.get("pii")), meenaPg).get("phone"));

        // A role change away from manager, or deactivation, deletes the grant (no rotation in v1).
        patch(OWNER, "/api/manage/members/" + meena, Map.of("role", "KITCHEN_STAFF")).status(200);
        assertEquals(0, grantCount(meena));
        patch(OWNER, "/api/manage/members/" + meena, Map.of("role", "PG_MANAGER")).status(200);
        assertEquals(1, maps(obj(get(OWNER, "/api/keys/maintenance").status(200)).get("grants")).size());
        post(OWNER, "/api/keys/grants", Map.of("memberId", meena, "memberKeyId", key.get("keyId"),
                "wrap", E2e.wrap(d, t.publicOf("meena")))).status(204);
        assertEquals(1, grantCount(meena));
        patch(OWNER, "/api/manage/members/" + meena, Map.of("status", "INACTIVE")).status(200);
        assertEquals(0, grantCount(meena));
    }

    private int grantCount(long memberId) {
        return t.deps().db().queryOne("SELECT COUNT(*) FROM pg_key_grants WHERE member_id = ?", rs -> rs.getInt(1), memberId).orElseThrow();
    }

    @Test
    void residentSeesOwnPiiAfterAdminMaintenance() {
        Map<String, Object> created = obj(post(MANAGER, "/api/manage/members", Map.of("fullName", "Ravi Kumar", "role", "RESIDENT",
                "pii", t.sealPii(t.pgPublicKey(MANAGER), null, Map.of("phone", "+91 97777 12345", "idProofNumber", "RAVI-ID-777")))).status(201));
        long ravi = num(map(created.get("member")).get("id"));
        // A new member has no key yet, so a member wrap is refused.
        assertTrue(errors(post(MANAGER, "/api/manage/members", Map.of("fullName", "X", "role", "RESIDENT",
                "pii", t.sealPii(t.pgPublicKey(MANAGER), t.memberPublicKey(ARJUN), Map.of("phone", "1"))))).containsKey("pii.memberWrap"));
        String raviTok = (String) t.http().post("/api/auth/join").header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("inviteCode", created.get("inviteCode"), "password", "ravi-password", "device", t.proof("ravi"),
                        "memberKey", t.newMemberKey("ravi", "ravi-password")))
                .expect(200).json(Map.class).get("accessToken");
        Map<String, Object> before = t.as(raviTok, t.http().get("/api/me/profile")).expect(200).json(Map.class);
        assertEquals(1, ((List<?>) map(before.get("pii")).get("wraps")).size(), "PG wrap only, for now");

        // The manager's maintenance re-wraps Ravi's PII content key to his new key.
        List<Map<String, Object>> pii = maps(obj(get(MANAGER, "/api/keys/maintenance").status(200)).get("pii"));
        Map<String, Object> job = pii.stream().filter(p -> num(p.get("memberId")) == ravi).findFirst().orElseThrow();
        PrivateKey pg = t.pgPrivate(MANAGER, t.unlock(MANAGER));
        byte[] content = E2e.unwrap(t.deps().fromJson(t.deps().toJson(job.get("pgWrap")), E2e.KeyWrap.class), pg);
        Map<String, Object> key = map(job.get("key"));
        problem(post(GRN_OWNER, "/api/keys/pii-wraps", Map.of("memberId", ravi, "memberKeyId", key.get("keyId"),
                "wrap", E2e.wrap(content, (String) key.get("publicKey")))), 404, "NOT_FOUND"); // another PG's row
        post(MANAGER, "/api/keys/pii-wraps", Map.of("memberId", ravi, "memberKeyId", key.get("keyId"),
                "wrap", E2e.wrap(content, (String) key.get("publicKey")))).status(204);
        assertTrue(maps(obj(get(MANAGER, "/api/keys/maintenance").status(200)).get("pii")).stream()
                .noneMatch(p -> num(p.get("memberId")) == ravi));
        Map<String, Object> after = t.as(raviTok, t.http().get("/api/me/profile")).expect(200).json(Map.class);
        assertEquals("RAVI-ID-777", t.openPii(map(after.get("pii")), t.keyOf("ravi")).get("idProofNumber"));
    }

    @Test
    void passwordChangeRewrapsTheKeyAndNeedsTenCharacters() {
        PrivateKey before = t.unlock(KARTHIK);
        assertTrue(errors(post(KARTHIK, "/api/me/password", Map.of("current", "nestly-demo", "next", "short-pw9",
                "privateWrap", E2e.passwordWrap(E2e.scalar(before), "short-pw9")))).containsKey("next"));
        assertTrue(errors(post(KARTHIK, "/api/me/password", Map.of("current", "nestly-demo", "next", "long-enough-pw")))
                .containsKey("privateWrap"));
        post(KARTHIK, "/api/me/password", Map.of("current", "nestly-demo", "next", "long-enough-pw",
                "privateWrap", E2e.passwordWrap(E2e.scalar(before), "long-enough-pw"))).status(204);
        assertArrayEquals(E2e.scalar(before), E2e.scalar(t.unlock(KARTHIK, "long-enough-pw")), "same key pair, new wrap");
        // A join without a member key is refused.
        String code = (String) obj(post(MANAGER, "/api/manage/members/" + dbMemberId(KARTHIK) + "/invite", Map.of()).status(200))
                .get("inviteCode");
        assertNull(t.memberPublicKey(KARTHIK), "a new invite forgets the old key");
        JoltTest.Result r = t.http().post("/api/auth/join").header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("inviteCode", code, "password", "karthik-pass-2", "device", t.proof("k2"))).send();
        assertEquals(422, r.status(), r.text());
    }

    @Test
    void ownerRestoresAccessWithTheRecoveryCode() {
        long owner = dbMemberId(OWNER);
        // The owner's grant is lost (say, a key change); the recovery wrap brings the PG key back.
        t.deps().db().update("DELETE FROM pg_key_grants WHERE member_id = ?", owner);
        assertNull(obj(get(OWNER, "/api/keys/me").status(200)).get("grant"));
        Map<String, Object> rec = obj(get(OWNER, "/api/keys/recovery").status(200));
        E2e.PasswordWrap rw = t.deps().fromJson(t.deps().toJson(rec.get("recoveryWrap")), E2e.PasswordWrap.class);
        byte[] d = E2e.passwordUnwrap(rw, E2e.normalizeRecoveryCode("srvd-em0r-ecvr-y000-0000-0000-0001"));
        String mine = t.memberPublicKey(OWNER);
        post(OWNER, "/api/keys/grants", Map.of("memberId", owner, "memberKeyId", E2e.keyId(mine), "wrap", E2e.wrap(d, mine))).status(204);
        assertNotNull(obj(get(OWNER, "/api/keys/me").status(200)).get("grant"));
        // Managers cannot self-grant; a new recovery code needs the PG key unlocked (a current grant).
        String mgrPub = t.memberPublicKey(MANAGER);
        problem(post(MANAGER, "/api/keys/grants", Map.of("memberId", dbMemberId(MANAGER), "memberKeyId", E2e.keyId(mgrPub),
                "wrap", E2e.wrap(d, mgrPub))), 403, "FORBIDDEN");
        put(OWNER, "/api/keys/recovery", Map.of("recoveryWrap", E2e.passwordWrap(d, "NEWCODE", new byte[16]))).status(204);
        t.deps().db().update("DELETE FROM pg_key_grants WHERE member_id = ?", owner);
        problem(put(OWNER, "/api/keys/recovery", Map.of("recoveryWrap", E2e.passwordWrap(d, "NEWCODE2", new byte[16]))), 403, "FORBIDDEN");
    }

    private JoltTest.Result put(String who, String path, Object body) {
        return t.as(tok(who), t.http().put(path).json(body)).send();
    }

    // ------------------------------------------------------------------ the operator sees nothing

    @Test
    void platformAdminGetsNothingDecryptable() {
        String admin = t.loginPlatformAdmin();
        Map<String, Object> login = t.http().post("/api/auth/login").header("Sec-Fetch-Site", "same-origin")
                .json(Map.of("loginId", "admin@nestly.test", "password", "admin-password-123")).expect(200).json(Map.class);
        assertNull(login.get("memberKey"));
        t.as(admin, t.http().get("/api/manage/members")).expect(403);
        t.as(admin, t.http().get("/api/me/profile")).expect(403);
        t.as(admin, t.http().get("/api/keys/overview")).expect(403);
        t.as(admin, t.http().get("/api/keys/recovery")).expect(403);
        t.as(admin, t.http().get("/api/files/1")).expect(403);
        t.as(admin, t.http().get("/api/chat/channels")).expect(403);
        String pgs = t.as(admin, t.http().get("/api/platform/pgs")).expect(200).text();
        for (String leak : List.of("9840", "@example", "sealed", "Wrap", "wrap", "publicKey")) {
            assertFalse(pgs.contains(leak), leak + " in " + pgs);
        }
    }

    @Test
    void crossPgKeyAndFileIdsAre404() {
        long srvDm = t.deps().db().queryOne("SELECT id FROM chat_channels WHERE kind = 'DM' ORDER BY id LIMIT 1", rs -> rs.getLong(1))
                .orElseThrow();
        long srvFile = t.deps().db().queryOne("SELECT id FROM files WHERE pg_id = (SELECT pg_id FROM members WHERE member_code = ?)"
                + " ORDER BY id LIMIT 1", rs -> rs.getLong(1), ARJUN).orElseThrow();
        problem(get(GRN_OWNER, "/api/files/" + srvFile), 404, "NOT_FOUND");
        problem(post(GRN_OWNER, "/api/chat/channels/" + srvDm + "/keys", Map.of("gen", 1, "wraps", List.of())), 404, "NOT_FOUND");
        problem(post(GRN_OWNER, "/api/keys/grants", Map.of("memberId", dbMemberId(MANAGER), "memberKeyId", "0".repeat(32),
                "wrap", Map.of())), 404, "NOT_FOUND");
        String grnMembers = get(GRN_OWNER, "/api/manage/members").status(200).text();
        assertFalse(grnMembers.contains("SRV-"));
    }

    // ------------------------------------------------------------------ bytes at rest

    @Test
    void databaseFileHoldsNoPlaintextPiiOrDms() throws Exception {
        // Real API use on top of the demo seed: new encrypted PII, an encrypted DM, an encrypted upload.
        post(MANAGER, "/api/manage/members", Map.of("fullName", "Sita Raman", "role", "RESIDENT",
                "pii", t.sealPii(t.pgPublicKey(MANAGER), null, Map.of("phone", "+91 93333 44444", "email", "sita.raman@mail.example",
                        "idProofNumber", "SITA-AADHAAR-5566")))).status(201);
        long dm = t.deps().db().queryOne("SELECT id FROM chat_channels WHERE kind = 'DM' ORDER BY id LIMIT 1", rs -> rs.getLong(1))
                .orElseThrow();
        sendDm(ARJUN, dm, "The spare key is under the blue flower pot").status(201);
        Map<String, Object> f = t.sealFile("NESTLY-SECRET-FILE-MARKER".getBytes(StandardCharsets.UTF_8), t.pgPublicKey(ARJUN),
                t.memberPublicKey(ARJUN));
        upload(ARJUN, (byte[]) f.get("ciphertext"), (String) f.get("envelope")).status(201);
        post(KARTHIK, "/api/me/password", Map.of("current", "nestly-demo", "next", "karthik-rotated-pw",
                "privateWrap", E2e.passwordWrap(E2e.scalar(t.unlock(KARTHIK)), "karthik-rotated-pw"))).status(204);

        // Flush the WAL into the main file, then scan every byte of every SQLite file.
        t.deps().db().queryOne("PRAGMA wal_checkpoint(TRUNCATE)", rs -> rs.getInt(1));
        StringBuilder all = new StringBuilder();
        List<String> scanned = new ArrayList<>();
        try (var files = Files.list(t.dir())) {
            for (Path p : files.filter(Files::isRegularFile).toList()) {
                all.append(new String(Files.readAllBytes(p), StandardCharsets.ISO_8859_1));
                scanned.add(p.getFileName().toString());
            }
        }
        assertTrue(scanned.contains("t.db"), scanned.toString());
        String bytes = all.toString();
        assertTrue(bytes.contains("Sunrise Residency"), "sanity: plaintext data is visible to this scan");
        List<String> secrets = List.of(
                // demo PII: phones, emails, addresses, ID numbers
                "9840000011", "9840000001", "9840000111", "arjun@example.com", "ramesh@example.com", "@example.com",
                "Home town address", "XXXX-XXXX-", "Aadhaar",
                // demo DMs
                "HDMI cable", "in my drawer", "return it tomorrow",
                // API use
                "93333", "sita.raman", "SITA-AADHAAR", "blue flower pot", "NESTLY-SECRET-FILE-MARKER",
                // passwords
                "karthik-rotated-pw");
        for (String s : secrets) {
            assertFalse(bytes.contains(s), "plaintext \"" + s + "\" found in the database files");
            assertFalse(bytes.contains(new String(s.getBytes(StandardCharsets.UTF_16LE), StandardCharsets.ISO_8859_1)), s + " (UTF-16)");
        }
    }

    @Test
    void envelopeHelpersRoundTrip() {
        // Java-side sanity for the shared format (scripts/crypto-interop.mjs checks Java <-> WebCrypto).
        KeyPair kp = E2e.newKeyPair();
        byte[] secret = E2e.random(32);
        E2e.KeyWrap w = E2e.wrap(secret, E2e.spki(kp.getPublic()));
        assertTrue(E2e.validWrap(w));
        assertArrayEquals(secret, E2e.unwrap(w, E2e.privateKey(E2e.scalar(kp.getPrivate()))));
        assertEquals("ABCD0123456789", E2e.normalizeRecoveryCode("abcd-o123-4567-89"));
        assertEquals("1100", E2e.normalizeRecoveryCode("il-Oo"));
        assertFalse(E2e.validPublicKey("AAAA"));
    }
}
