// End-to-end smoke test of the security core against a running server (node scripts/smoke.mjs).
// Simulates browsers with WebCrypto device keys and the real end-to-end crypto module of the UI
// (web/src/crypto, bundled on the fly with the esbuild that Vite ships), exactly as the UI does.
// The server must run on a fresh database with DEMO_SEED=true (the default is now false) and
// ADMIN_EMAIL=admin@nestly.dev ADMIN_PASSWORD=admin-password-123.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const BASE = process.env.BASE || "http://127.0.0.1:8080";
const { subtle } = globalThis.crypto;
let failures = 0;

function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
  if (!cond) failures++;
}

// ------------------------------------------------------------------ the UI's crypto module
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "nestly-smoke-"));
writeFileSync(
  join(work, "entry.ts"),
  ["envelope", "recovery", "encoding"].map((m) => `export * from ${JSON.stringify(join(root, `web/src/crypto/${m}.ts`).replace(/\\/g, "/"))};`).join("\n"),
);
const esbuild = createRequire(join(root, "web", "package.json"))("esbuild");
await esbuild.build({ entryPoints: [join(work, "entry.ts")], bundle: true, format: "esm", platform: "neutral", outfile: join(work, "c.mjs"), logLevel: "error" });
const E = await import(pathToFileURL(join(work, "c.mjs")).href);
rmSync(work, { recursive: true, force: true });
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

class Browser {
  constructor(label) {
    this.label = label;
    this.cookie = "";
    this.token = "";
  }
  async init() {
    this.keys = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    this.pub = Buffer.from(await subtle.exportKey("spki", this.keys.publicKey)).toString("base64");
    return this;
  }
  async call(method, path, body, headers = {}) {
    const h = { ...headers };
    if (body !== undefined && !(body instanceof FormData)) h["Content-Type"] = "application/json";
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    if (this.cookie) h.Cookie = this.cookie;
    h["Sec-Fetch-Site"] = "same-origin";
    const res = await fetch(BASE + path, {
      method,
      headers: h,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
    const sc = res.headers.get("set-cookie");
    if (sc && sc.startsWith("nestly_rt=")) this.cookie = sc.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, text };
  }
  async proof() {
    const c = await this.call("POST", "/api/auth/challenge", {});
    const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.keys.privateKey, new TextEncoder().encode(c.json.nonce));
    return { publicKey: this.pub, nonce: c.json.nonce, signature: Buffer.from(sig).toString("base64"), label: this.label };
  }
  /** Signs in and, like the UI, unwraps the member key with the password. */
  async login(loginId, password = "nestly-demo") {
    const r = await this.call("POST", "/api/auth/login", { loginId, password, device: await this.proof() });
    if (r.status === 200) {
      this.token = r.json.accessToken;
      this.me = r.json.me;
      if (r.json.memberKey) {
        const d = await E.passwordUnwrap(r.json.memberKey.privateWrap, password);
        this.member = { keyId: r.json.memberKey.keyId, publicKey: r.json.memberKey.publicKey, key: await E.importPrivate(d, r.json.memberKey.publicKey) };
      }
    }
    return r;
  }
  /** The PG private key from this admin's grant. */
  async pgKey() {
    const s = (await this.call("GET", "/api/keys/me")).json;
    if (!s.grant) return null;
    const d = await E.unwrapSecret(s.grant, this.member.key);
    return { keyId: s.pgKey.keyId, publicKey: s.pgKey.publicKey, d, key: await E.importPrivate(d, s.pgKey.publicKey) };
  }
  async openPii(sealedPii, holder) {
    const w = sealedPii.wraps.find((x) => x.to === holder.keyId);
    if (!w) return null;
    const content = await E.unwrapSecret(w, holder.key);
    return JSON.parse(dec(await E.open(content, sealedPii.sealed)));
  }
}

async function sealPii(pii, pgPublic, memberPublic) {
  const key = E.newContentKey();
  const out = { sealed: await E.seal(key, enc(JSON.stringify(pii))), pgWrap: await E.wrapSecret(key, pgPublic) };
  if (memberPublic) out.memberWrap = await E.wrapSecret(key, memberPublic);
  return out;
}

async function newMemberKey(password) {
  const fresh = await E.generateKeyPair();
  return { fresh, memberKey: { publicKey: fresh.publicKey, privateWrap: await E.passwordWrap(fresh.d, password) } };
}

const main = async () => {
  const health = await fetch(BASE + "/api/health").then((r) => r.json());
  check("health", health.status === "UP");

  const phone = await new Browser("Chrome on Android").init();
  let r = await phone.login("SRV-0004");
  check("first login binds device", r.status === 200, `status=${r.status}`);
  check("me has member code + pg", r.json?.me?.memberCode === "SRV-0004" && r.json?.me?.pg?.code === "SRV");
  check("login returns the password-wrapped member key, and it unwraps", !!phone.member && r.json.memberKey.privateWrap.iter === 600000);

  const laptop = await new Browser("Firefox on Windows").init();
  r = await laptop.login("SRV-0004");
  check("second device is DEVICE_PENDING", r.status === 403 && r.json.code === "DEVICE_PENDING", JSON.stringify(r.json));

  r = await phone.login("SRV-0004");
  check("original device still works", r.status === 200);

  const bad = await new Browser("x").init();
  r = await bad.call("POST", "/api/auth/login", { loginId: "SRV-0004", password: "wrong-pass", device: await bad.proof() });
  check("wrong password 401", r.status === 401 && r.json.code === "BAD_CREDENTIALS");

  // Replay: reuse a consumed nonce.
  const p = await phone.proof();
  await phone.call("POST", "/api/auth/login", { loginId: "SRV-0004", password: "nestly-demo", device: p });
  r = await phone.call("POST", "/api/auth/login", { loginId: "SRV-0004", password: "nestly-demo", device: p });
  check("replayed nonce rejected", r.status === 400, `status=${r.status}`);

  // Signature from another key over the same nonce.
  const forged = await laptop.proof();
  forged.publicKey = phone.pub;
  r = await laptop.call("POST", "/api/auth/login", { loginId: "SRV-0004", password: "nestly-demo", device: forged });
  check("signature with wrong key rejected", r.status === 401, `status=${r.status}`);

  // Resident sees no PII.
  r = await phone.call("GET", "/api/members");
  const blob = JSON.stringify(r.json);
  check("resident member list ok", r.status === 200 && Array.isArray(r.json) && r.json.length >= 8);
  check("resident list has no phone/email", !/9840|@example|phone|email|Aadhaar/i.test(blob));
  r = await phone.call("GET", "/api/manage/members");
  check("resident blocked from /manage/members", r.status === 403);
  r = await phone.call("GET", "/api/me/profile");
  check("resident opens own PII with own key", (await phone.openPii(r.json.pii, phone.member))?.phone === "+91 9840000011");

  // Manager: PII arrives encrypted and opens with the PG key from the manager's grant.
  const mgr = await new Browser("Edge on Windows").init();
  r = await mgr.login("SRV-0002");
  check("manager login", r.status === 200);
  r = await mgr.call("GET", "/api/manage/device-requests?status=PENDING");
  const reqs = r.json;
  check("manager sees pending request", Array.isArray(reqs) && reqs.some((d) => d.member.memberCode === "SRV-0004" && d.label === "Firefox on Windows"));
  r = await mgr.call("GET", "/api/manage/members");
  check("member list carries ciphertext only", r.status === 200 && !r.text.includes("9840000011") && r.text.includes("\"wraps\""));
  const pg = await mgr.pgKey();
  check("manager holds the PG key (grant opens)", !!pg && (await E.keyMatches(pg.key, pg.publicKey)));
  const arjun = r.json.find((m) => m.memberCode === "SRV-0004");
  check("manager decrypts PII", (await mgr.openPii(arjun.pii, pg))?.phone === "+91 9840000011");
  const reqId = reqs.find((d) => d.member.memberCode === "SRV-0004").id;
  r = await mgr.call("POST", `/api/manage/device-requests/${reqId}/approve`);
  check("approve device", r.status === 200 && r.json.status === "APPROVED", JSON.stringify(r.json));

  r = await phone.call("GET", "/api/me");
  check("old device session ended after approval", r.status === 401, `status=${r.status}`);
  r = await phone.call("POST", "/api/auth/refresh", {});
  check("old device refresh revoked", r.status === 401, `status=${r.status}`);
  r = await laptop.login("SRV-0004");
  check("new device logs in (and unlocks the same key)", r.status === 200 && laptop.member?.keyId === phone.member.keyId);
  r = await laptop.call("POST", "/api/auth/refresh", {});
  check("refresh rotates", r.status === 200 && r.json.me.memberCode === "SRV-0004" && r.json.memberKey === null);

  // Tenant isolation: GRN owner cannot see SRV rooms/members.
  const grn = await new Browser("Safari on iPhone").init();
  r = await grn.login("GRN-0001");
  check("GRN owner login", r.status === 200);
  r = await grn.call("GET", "/api/manage/members");
  check("GRN sees only GRN members", r.json.every((m) => m.memberCode.startsWith("GRN-")), `${r.json.length} members`);
  const srvRooms = (await mgr.call("GET", "/api/rooms")).json;
  r = await grn.call("PATCH", `/api/manage/rooms/${srvRooms[0].id}`, { capacity: 5 });
  check("cross-PG room id is 404", r.status === 404, `status=${r.status}`);
  r = await grn.call("POST", `/api/manage/device-requests/${reqId}/approve`);
  check("cross-PG device request is 404", r.status === 404, `status=${r.status}`);
  r = await grn.call("POST", "/api/keys/grants", { memberId: arjun.id, memberKeyId: "0".repeat(32), wrap: {} });
  check("cross-PG grant is 404", r.status === 404, `status=${r.status}`);

  // Manager cannot approve an owner; owner device change goes to the platform admin.
  const ownerPhone = await new Browser("Owner phone").init();
  check("owner first login", (await ownerPhone.login("SRV-0001")).status === 200);
  const ownerNew = await new Browser("Owner new phone").init();
  r = await ownerNew.login("SRV-0001");
  check("owner new device pending", r.json.code === "DEVICE_PENDING");
  r = await mgr.call("GET", "/api/manage/device-requests?status=PENDING");
  check("manager does not see owner request", !r.json.some((d) => d.member.memberCode === "SRV-0001"));
  const admin = new Browser("admin");
  r = await admin.call("POST", "/api/auth/login", { loginId: "admin@nestly.dev", password: "admin-password-123" });
  admin.token = r.json.accessToken;
  check("platform admin login", r.status === 200 && r.json.me.role === "PLATFORM_ADMIN" && !r.json.memberKey);
  r = await admin.call("GET", "/api/platform/device-requests?status=PENDING");
  check("platform admin sees owner request", r.json.some((d) => d.member.memberCode === "SRV-0001"));
  r = await admin.call("GET", "/api/platform/pgs");
  check("platform lists PGs without PII", r.json.length === 2 && !/9840|wrap|sealed/.test(JSON.stringify(r.json)));
  r = await admin.call("GET", "/api/keys/me");
  check("platform admin has no keys", r.status === 403);

  // Member onboarding with invite: PII encrypted to the PG key; plaintext refused.
  r = await mgr.call("POST", "/api/manage/members", { fullName: "Plain Text", role: "RESIDENT", phone: "9876543210" });
  check("plaintext PII refused", r.status === 422 && r.json.errors?.phone, JSON.stringify(r.json));
  const pii = { phone: "+91 98765 43210", email: "testy@mail.test", homeAddress: "", emergencyContact: "", idProofType: "PAN", idProofNumber: "ABCDE1234F" };
  r = await mgr.call("POST", "/api/manage/members", { fullName: "Test Resident", role: "RESIDENT", monthlyRent: 8000,
    roomId: srvRooms.find((x) => x.label === "B-202").id, pii: await sealPii(pii, pg.publicKey) });
  check("create member", r.status === 201 && r.json.inviteCode?.length === 8 && !r.text.includes("98765"), r.text.slice(0, 200));
  const invite = r.json.inviteCode;
  const newbieId = r.json.member.id;
  const newbie = await new Browser("Newbie phone").init();
  r = await newbie.call("POST", "/api/auth/join", { inviteCode: invite, password: "short-pw", device: await newbie.proof(), memberKey: (await newMemberKey("short-pw")).memberKey });
  check("join needs 10+ character password", r.status === 422 && r.json.errors?.password);
  const nk = await newMemberKey("secret-pass-1");
  r = await newbie.call("POST", "/api/auth/join", { inviteCode: invite, password: "secret-pass-1", displayName: "Testy", device: await newbie.proof(), memberKey: nk.memberKey });
  newbie.token = r.json?.accessToken;
  check("join with invite", r.status === 200 && r.json.me.displayName === "Testy" && r.json.me.room === "B-202", r.text.slice(0, 200));
  newbie.member = { keyId: await E.keyId(nk.fresh.publicKey), publicKey: nk.fresh.publicKey, key: await E.importPrivate(nk.fresh.d, nk.fresh.publicKey) };
  r = await newbie.call("POST", "/api/auth/join", { inviteCode: invite, password: "secret-pass-1", device: await newbie.proof(), memberKey: nk.memberKey });
  check("invite is single use", r.status === 400 && r.json.code === "INVALID_INVITE");
  r = await newbie.call("GET", "/api/me/profile");
  check("before maintenance the newbie cannot open own PII", (await newbie.openPii(r.json.pii, newbie.member)) === null);
  // Key maintenance (the manager's browser): wrap the newbie's PII to the newbie's new key.
  const todo = (await mgr.call("GET", "/api/keys/maintenance")).json;
  const job = todo.pii.find((x) => x.memberId === newbieId);
  check("maintenance lists the newbie's PII", !!job);
  const content = await E.unwrapSecret(job.pgWrap, pg.key);
  r = await mgr.call("POST", "/api/keys/pii-wraps", { memberId: newbieId, memberKeyId: job.key.keyId, wrap: await E.wrapSecret(content, job.key.publicKey) });
  check("maintenance wrap accepted", r.status === 204, `status=${r.status}`);
  r = await newbie.call("GET", "/api/me/profile");
  check("newbie opens own PII after maintenance", (await newbie.openPii(r.json.pii, newbie.member))?.idProofNumber === "ABCDE1234F");
  r = await mgr.call("POST", "/api/manage/members", { fullName: "X", role: "PG_MANAGER" });
  check("manager cannot create manager", r.status === 403);

  // Signup a new PG: every key is made in the browser; the server never sees phone/email.
  const founder = await new Browser("Founder").init();
  r = await founder.call("POST", "/api/public/signup", { pgName: "Test PG", pgCode: "TPL", ownerName: "Founder One", ownerPhone: "9000000000", password: "founder-pass", device: await founder.proof() });
  check("signup with plaintext phone refused", r.status === 422 && r.json.errors?.ownerPhone, r.text.slice(0, 200));
  const fk = await newMemberKey("founder-pass");
  const pgFresh = await E.generateKeyPair();
  const code = E.generateRecoveryCode();
  const signup = {
    pgName: "Test PG", pgCode: "TST", ownerName: "Founder One", password: "founder-pass", device: await founder.proof(),
    memberKey: fk.memberKey,
    pgKey: { publicKey: pgFresh.publicKey, recoveryWrap: await E.passwordWrap(pgFresh.d, E.normalizeRecoveryCode(code)), ownerGrant: await E.wrapSecret(pgFresh.d, fk.fresh.publicKey) },
    ownerPii: await sealPii({ phone: "9000000000", email: "", homeAddress: "", emergencyContact: "", idProofType: "", idProofNumber: "" }, pgFresh.publicKey, fk.fresh.publicKey),
  };
  r = await founder.call("POST", "/api/public/signup", signup);
  check("signup creates PG", r.status === 201 && r.json.me.memberCode === "TST-0001", r.text.slice(0, 200));
  founder.token = r.json.accessToken;
  r = await founder.call("GET", "/api/keys/recovery");
  const back = await E.passwordUnwrap(r.json.recoveryWrap, E.normalizeRecoveryCode(code.toLowerCase()));
  check("recovery code unwraps the PG key", Buffer.from(back).equals(Buffer.from(pgFresh.d)));

  // Files: encrypted in the browser; the server stores and returns ciphertext.
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d605cc0000000049454e44ae426082", "hex");
  const header = enc(JSON.stringify({ type: "image/png", name: "p.png" }));
  const plain = new Uint8Array(2 + header.length + png.length);
  plain[0] = header.length >> 8;
  plain[1] = header.length & 0xff;
  plain.set(header, 2);
  plain.set(png, 2 + header.length);
  const fileKey = E.newContentKey();
  const sealedFile = await E.encryptWithIv(fileKey, plain);
  const keysMe = (await laptop.call("GET", "/api/keys/me")).json;
  const envelope = { v: 1, iv: sealedFile.iv, wraps: [await E.wrapSecret(fileKey, keysMe.pgKey.publicKey), await E.wrapSecret(fileKey, laptop.member.publicKey)] };
  const fd = new FormData();
  fd.append("file", new Blob([sealedFile.ct], { type: "application/octet-stream" }), "sealed.bin");
  fd.append("envelope", JSON.stringify(envelope));
  r = await laptop.call("POST", "/api/files", fd);
  check("upload encrypted file", r.status === 201 && r.json.encrypted === true, JSON.stringify(r.json));
  const fileId = r.json.id;
  r = await mgr.call("GET", `/api/files/${fileId}`);
  const pgWrap = r.json.envelope?.wraps.find((w) => w.to === pg.keyId);
  const opened = pgWrap ? await E.decryptWithIv(await E.unwrapSecret(pgWrap, pg.key), r.json.envelope.iv, E.fromB64(r.json.data)) : null;
  check("admin decrypts the file", r.status === 200 && !!opened && Buffer.from(opened.slice(2 + header.length)).equals(png));
  r = await newbie.call("GET", `/api/files/${fileId}`);
  check("other resident cannot read file", r.status === 404);
  const fd2 = new FormData();
  fd2.append("file", new Blob([png], { type: "image/png" }), "x.png");
  r = await laptop.call("POST", "/api/files", fd2);
  check("unencrypted upload rejected", r.status === 415);

  // DMs: the demo DM decrypts for Arjun; a new message is stored as ciphertext.
  r = await laptop.call("GET", "/api/chat/channels");
  const dm = r.json.find((c) => c.kind === "DM");
  const myWrap = dm.keys.mine.find((x) => x.gen === 1);
  const channelKey = await E.unwrapSecret(myWrap.wrap, laptop.member.key);
  check("demo DM preview decrypts", dec(await E.open(channelKey, JSON.parse(dm.lastMessage.body))) === "Thanks! Will return it tomorrow.");
  r = await laptop.call("POST", `/api/chat/channels/${dm.id}/messages`, { body: "plaintext dm" });
  check("plaintext DM refused", r.status === 422);
  const body = JSON.stringify(await E.seal(channelKey, enc("smoke secret dm"), 1));
  r = await laptop.call("POST", `/api/chat/channels/${dm.id}/messages`, { body });
  check("encrypted DM accepted, echoed as ciphertext", r.status === 201 && r.json.encrypted === true && !r.text.includes("smoke secret"));

  // Settings
  r = await phone.call("GET", "/api/pg/settings");
  r = await laptop.call("GET", "/api/pg/settings");
  check("settings readable by member", r.status === 200 && r.json.mealCutoffs.LUNCH.time === "09:30");
  r = await laptop.call("PUT", "/api/pg/settings", r.json);
  check("resident cannot write settings", r.status === 403);

  console.log(failures === 0 ? "\nALL PASSED" : `\n${failures} FAILED`);
  process.exit(failures ? 1 : 0);
};
main().catch((e) => { console.error(e); process.exit(2); });
