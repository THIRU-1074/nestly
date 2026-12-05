// End-to-end smoke test of the security core against a running server (node scripts/smoke.mjs).
// Simulates browsers with WebCrypto device keys, exactly as the UI does.
// The server must run on a fresh database with DEMO_SEED=true (the default is now false) and
// ADMIN_EMAIL=admin@nestly.dev ADMIN_PASSWORD=admin-password-123.
const BASE = process.env.BASE || "http://127.0.0.1:8080";
const { subtle } = globalThis.crypto;
let failures = 0;

function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
  if (!cond) failures++;
}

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
    return { status: res.status, json };
  }
  async proof() {
    const c = await this.call("POST", "/api/auth/challenge", {});
    const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.keys.privateKey, new TextEncoder().encode(c.json.nonce));
    return { publicKey: this.pub, nonce: c.json.nonce, signature: Buffer.from(sig).toString("base64"), label: this.label };
  }
  async login(loginId, password = "nestly-demo") {
    const r = await this.call("POST", "/api/auth/login", { loginId, password, device: await this.proof() });
    if (r.status === 200) this.token = r.json.accessToken;
    return r;
  }
}

const main = async () => {
  const health = await fetch(BASE + "/api/health").then((r) => r.json());
  check("health", health.status === "UP");

  const phone = await new Browser("Chrome on Android").init();
  let r = await phone.login("SRV-0004");
  check("first login binds device", r.status === 200, `status=${r.status}`);
  check("me has member code + pg", r.json?.me?.memberCode === "SRV-0004" && r.json?.me?.pg?.code === "SRV");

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

  // Manager approves the laptop.
  const mgr = await new Browser("Edge on Windows").init();
  r = await mgr.login("SRV-0002");
  check("manager login", r.status === 200);
  r = await mgr.call("GET", "/api/manage/device-requests?status=PENDING");
  const reqs = r.json;
  check("manager sees pending request", Array.isArray(reqs) && reqs.some((d) => d.member.memberCode === "SRV-0004" && d.label === "Firefox on Windows"));
  r = await mgr.call("GET", "/api/manage/members");
  check("manager sees PII", r.status === 200 && JSON.stringify(r.json).includes("9840000011"));
  const reqId = reqs.find((d) => d.member.memberCode === "SRV-0004").id;
  r = await mgr.call("POST", `/api/manage/device-requests/${reqId}/approve`);
  check("approve device", r.status === 200 && r.json.status === "APPROVED", JSON.stringify(r.json));

  r = await phone.call("GET", "/api/me");
  check("old device session ended after approval", r.status === 401, `status=${r.status}`);
  r = await phone.call("POST", "/api/auth/refresh", {});
  check("old device refresh revoked", r.status === 401, `status=${r.status}`);
  r = await laptop.login("SRV-0004");
  check("new device logs in", r.status === 200);
  r = await laptop.call("POST", "/api/auth/refresh", {});
  check("refresh rotates", r.status === 200 && r.json.me.memberCode === "SRV-0004");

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
  check("platform admin login", r.status === 200 && r.json.me.role === "PLATFORM_ADMIN");
  r = await admin.call("GET", "/api/platform/device-requests?status=PENDING");
  check("platform admin sees owner request", r.json.some((d) => d.member.memberCode === "SRV-0001"));
  r = await admin.call("GET", "/api/platform/pgs");
  check("platform lists PGs without PII", r.json.length === 2 && !/9840/.test(JSON.stringify(r.json)));

  // Member onboarding with invite.
  r = await mgr.call("POST", "/api/manage/members", { fullName: "Test Resident", role: "RESIDENT", phone: "9876543210", monthlyRent: 8000, roomId: srvRooms.find((x) => x.label === "B-202").id });
  check("create member", r.status === 201 && r.json.inviteCode?.length === 8, JSON.stringify(r.json).slice(0, 200));
  const invite = r.json.inviteCode;
  const newbie = await new Browser("Newbie phone").init();
  r = await newbie.call("POST", "/api/auth/join", { inviteCode: invite, password: "secret-pass-1", displayName: "Testy", device: await newbie.proof() });
  newbie.token = r.json?.accessToken;
  check("join with invite", r.status === 200 && r.json.me.displayName === "Testy" && r.json.me.room === "B-202", JSON.stringify(r.json).slice(0, 200));
  r = await newbie.call("POST", "/api/auth/join", { inviteCode: invite, password: "secret-pass-1", device: await newbie.proof() });
  check("invite is single use", r.status === 400 && r.json.code === "INVALID_INVITE");
  r = await mgr.call("POST", "/api/manage/members", { fullName: "X", role: "PG_MANAGER", phone: "9876543211" });
  check("manager cannot create manager", r.status === 403);

  // Signup a new PG.
  const founder = await new Browser("Founder").init();
  r = await founder.call("POST", "/api/public/signup", { pgName: "Test PG", pgCode: "TST", ownerName: "Founder One", ownerPhone: "9000000000", password: "founder-pass", device: await founder.proof() });
  check("signup creates PG", r.status === 201 && r.json.me.memberCode === "TST-0001", JSON.stringify(r.json).slice(0, 200));

  // Files
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d605cc0000000049454e44ae426082", "hex");
  const fd = new FormData();
  fd.append("file", new Blob([png], { type: "image/png" }), "p.png");
  r = await laptop.call("POST", "/api/files", fd);
  check("upload png", r.status === 201 && r.json.contentType === "image/png", JSON.stringify(r.json));
  const fileId = r.json.id;
  r = await mgr.call("GET", `/api/files/${fileId}`);
  check("admin reads file", r.status === 200);
  r = await newbie.call("GET", `/api/files/${fileId}`);
  check("other resident cannot read file", r.status === 404);
  const fd2 = new FormData();
  fd2.append("file", new Blob([Buffer.from("<script>alert(1)</script>")], { type: "image/png" }), "x.png");
  r = await laptop.call("POST", "/api/files", fd2);
  check("non-image rejected", r.status === 415);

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
