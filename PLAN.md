# Nestly — PG CRM on Jolt + React: Implementation Plan

## 1. Stack (mirrors bookmyshow-jolt, which already runs on Render)
- **Backend:** Java 21, Jolt 0.5.1 (`jolt-core`, `jolt-auth`, `jolt-db`) from Maven Central, SQLite.
- **Frontend:** React 18 + Vite + strict TypeScript, built to static files and served by the Jolt server (same origin: no CORS, no Node at runtime).
- **Deploy:** one Docker image (node build stage → maven build stage → JRE runtime), `render.yaml` Blueprint, health check `/api/health`.

## 2. Multi-tenancy (one PG never sees another PG's data)
- Every business table has `pg_id NOT NULL`; every index starts with `pg_id`.
- JWT carries `sub`, `pg_id`, `role`, `device_id`. A `TenantScope` object is built once per request by middleware from the token — **never from the URL or body**.
- Repositories take `TenantScope` as their first argument and add `WHERE pg_id = ?` themselves; no SQL path accepts a raw pg id from the client.
- Cross-tenant ids return **404** (not 403) so ids can't be probed.
- Isolation test: two PGs seeded, every endpoint called with PG-A token against PG-B ids → must 404/empty.

## 3. Roles (RBAC)
| Role | Scope | Can |
|---|---|---|
| PLATFORM_ADMIN | all PGs | create PGs + owners, suspend PGs, approve **owner** device changes. Sees no resident PII. |
| PG_OWNER | own PG | everything in the PG, incl. managers, rent rates, branding, PII |
| PG_MANAGER | own PG | residents, rooms, complaints, rent verification, menu, device approvals, PII |
| KITCHEN_STAFF | own PG | meal headcounts, menu, menu feedback. No PII, no rent |
| RESIDENT | own PG | own profile/rent/complaints/meals, votes, feedback, hubs, chat. Others shown as display name + room only |

Permission matrix lives in one `Permissions` enum checked by a route-level guard; the frontend hides what the token's role can't do, but the server is the authority.

## 4. Identity, naming and device binding
- **Member ID:** human-readable per PG, e.g. `SRV-0042` (PG code + sequence), shown on profile/rent receipts. Display name/nickname is what other residents see.
- **PG branding:** name, short code, accent colour, logo initials — the UI themes itself per PG.
- **Join flow:** owner/manager creates a resident (or invite) → resident gets a one-time invite code → sets password → first device is bound automatically.
- **Device binding (MAC address is not readable by browsers, so):** the browser creates a **non-extractable ECDSA P-256 key** (WebCrypto) stored in IndexedDB. Login = password + signature over a server nonce. Server stores the public key per member.
  - Exactly **one active device** per member.
  - Unknown key at login → creates a `PENDING` device request, login refused with "awaiting approval".
  - Manager/owner approves → new device active, old one revoked, old refresh tokens killed. Owner's own device change → PLATFORM_ADMIN approves.
  - Clearing browser data / incognito / new phone = new key = approval needed. A device label (browser + OS) is shown to the approver.

## 5. Privacy (PII)
- PII (phone, email, home address, emergency contact, ID-proof type and number) is **end-to-end encrypted** (section 10): one sealed blob per member in `member_pii`, readable only in the browser of an OWNER/MANAGER (via the PG key) or of the member (via their own key). Resident-facing DTOs simply don't have those fields (enforced by type, plus tests that scan resident responses for phone/email patterns).
- Residents see their own PII (read + request change). The server refuses plaintext PII fields (422); format checks run in the browser, the server keeps size limits.

## 6. Features
1. **Rooms & allotment** — rooms (floor, type, sharing, rent/bed), beds, allot/vacate/transfer with history, occupancy board.
2. **Complaints** — category (plumbing, electrical, food, cleaning, Wi-Fi, other), priority, optional photo, status OPEN → IN_PROGRESS → RESOLVED → CLOSED (resident can reopen within 3 days), comment thread, assignee, age/SLA badge.
3. **Meal attendance (food-waste prevention)** — per day × meal (breakfast/lunch/dinner):
   - weekly default pattern (e.g. WFH Mon/Fri → lunch IN; office days → lunch OUT),
   - one-off overrides, and leave ranges (away → all meals OUT),
   - per-meal cut-off times set by PG (e.g. lunch locks 9:30 AM); after cut-off the resident can't change,
   - kitchen dashboard: headcount per meal for today/tomorrow, plus "meals saved" stats.
4. **Rent** — monthly dues generated per resident (rent + extras), resident uploads proof (UPI screenshot or photo of hard-copy receipt, compressed in the browser to < 1 MB) with UTR/amount/date; manager **approves/rejects with reason**; ledger and outstanding dues; duplicate UTR rejected.
5. **Menu** — weekly menu display (day × meal), **voting** (polls on next week's dishes, one vote per resident, live results), **feedback** (1–5 stars + comment per meal served; owner sees averages and worst-rated dishes).
6. **Workspace hub** — for WFH residents: co-working desks/meeting room with slot booking (no double booking), Wi-Fi + power-backup info, quiet-hours notice.
7. **Play area hub** — games/equipment catalogue (carrom, TT, chess, console), slot booking, **tournaments**: create, register, auto single-elimination bracket, record results, winner + leaderboard.
8. **Chat** — PG-wide `#general`, admin-only `#announcements`, and 1:1 DMs (display names only, no numbers). Live delivery via Jolt `Hub` + SSE, history via REST.
9. **Dashboard** per role: owner (occupancy, dues, open complaints, tomorrow's meal counts), resident (my dues, my meals today, announcements).

## 7. Security baseline
PBKDF2 passwords (new ones at least 10 characters), 15-min access JWT in memory + rotating refresh cookie, CSRF protection, rate limits on login/join, security headers, upload type/size checks (JPEG/PNG/WebP/PDF magic bytes, now in the browser before encryption; the server checks ciphertext size and envelope shape), audit log for approvals (rent, devices, allotments) and key events (grants, restores, recovery-code changes).

## 8. Work split (agents)
1. **Claude (me):** SPEC + API contract (TypeScript types + endpoint list) + DB schema, then the Jolt backend core (tenancy, auth, device binding, RBAC) — the security-critical part.
2. **Codex (gpt-6-luna):** remaining backend feature slices against the contract (rent, meals, menu, hubs, tournaments, chat) + Java tests.
3. **Gemini 4:** React UI against the same contract (all pages, mobile-first since residents use phones).
4. **Claude:** integrate, run end-to-end, tenant-isolation + PII tests, Docker build, push to GitHub, deploy on Render.
A cross-model review (Codex reviews Gemini's UI, Claude reviews Codex's backend) before deploy.

## 9. Known limits / honest caveats
- Render free plan disk is ephemeral → SQLite resets on each deploy (same as bookmyshow-jolt). See decision below.
- No real payment gateway — verification of uploaded proof is manual, as requested.
- No SMS/WhatsApp notifications in v1 (in-app only).
- End-to-end encryption limits: see section 10.

## 10. End-to-end encryption (owner-held keys)
Goal: someone holding the database file, the server logs and the Render environment (the operator included) cannot read residents' PII, uploaded files or DMs. Only the PG's owners and managers can, plus the person the data belongs to.

**Envelope format** (`web/src/crypto/envelope.ts` and `dev.thiru.nestly.crypto.E2e`, proved compatible both ways by `node scripts/crypto-interop.mjs`). Standard base64 for every binary field.
- `Sealed {v:1, k?, iv, ct}`: AES-256-GCM, 12-byte random IV, tag appended, no AAD. `k` is the DM key generation.
- `KeyWrap {to, epk, salt, iv, ct}`: a 32-byte secret for one P-256 key. Ephemeral ECDH, then HKDF-SHA256 (random 16-byte salt, info `nestly-wrap-v1`), then AES-256-GCM. `to` is the recipient key id.
- `PasswordWrap {v:1, kdf:"PBKDF2-SHA256", iter:600000, salt, iv, ct}`.
- Public keys: base64 SPKI. Key id: hex of the first 16 bytes of SHA-256(SPKI). Private keys travel only as their 32-byte scalar inside a wrap; the browser imports them as JWK, non-extractable.

**Keys**
- *Member key* (ECDH P-256 per member): public key plus the private scalar under PBKDF2(password). Made in the browser at join/signup and unwrapped at sign-in (the login response carries the wrap). It is cached in IndexedDB as a non-extractable CryptoKey and deleted at sign-out. A password change re-wraps it in the same request. A new invite (admin password reset) deletes it, so the next join makes a new key. PBKDF2 runs through WebCrypto, which is asynchronous and off the main thread, while the UI shows "Unlocking your data…".
- *PG key* (ECDH P-256 per PG): the public key is in the clear, so any member can encrypt to it. The private key exists only as wraps: grants to owner/manager member keys (`pg_key_grants`) and a recovery wrap under PBKDF2(recovery code). The recovery code is 28 Crockford-base32 characters (140 bits) shown once at signup, with copy, a .txt download and an "I have saved it" check. Settings, Security can restore access with the code or generate a new one.
- *Key maintenance*: every signed-in browser runs it after sign-in (and on the Members and Security pages). Admins holding the PG key grant it to owners/managers whose key is new, and wrap PII to members who joined later or re-keyed. Everyone re-wraps DM channel keys for a peer who re-keyed. The server lists the work and checks that each wrap targets the recipient's current key id; it never sees inside. Deactivation or a role change deletes the grant.

**What is encrypted**: member PII (signup owner phone/email too), files (payment proofs, complaint photos, bill files: `[u16 header len][{type,name}][bytes]` sealed, wraps to the PG key and the uploader), and DM bodies (a per-channel key with generations, wrapped to both participants; previews and SSE messages are decrypted in the browser). **Not encrypted**, so the server can keep working: amounts, dates, statuses, UTRs, names, member codes, rooms, meals, complaint text, expenses, inventory, the menu, #general and #announcements.

**Demo seed**: `seed/DemoCrypto` makes real keys with the same format. Demo member keys are wrapped with `nestly-demo` under one fixed salt, PG keys are granted to SRV's owner and manager and GRN's owner, and the fixed demo recovery codes are `SRVD-EM0R-ECVR-Y000-0000-0000-0001` (SRV) and `GRND-EM0R-ECVR-Y000-0000-0000-0002` (GRN), for demo use only. The database still holds no plaintext PII, files or DMs (EncryptionTest byte-scans it).

**Honest limits**
- The operator hosts the web code. A malicious operator could ship altered JavaScript, or insert a fake manager and key into the database for an honest admin's browser to grant the PG key to. This protects against database, log and environment inspection, not against an actively tampered app or server. Key fingerprints are shown on the Security page.
- The member key is password-wrapped, so a weak password could be guessed offline from a database copy. New passwords need at least 10 characters. The server sees the password at sign-in (to check its hash); it never stores or logs it.
- Revocation (deactivation, role change) stops new access but does not re-encrypt old data. The PG key is not rotated in v1.
- If every owner/manager loses access and the recovery code is lost, the encrypted data is gone for everyone.
- PII blobs are not bound to a member id (no AAD), so a tampering server could swap two members' blobs. That is detectable by eye, not by the client.
- Plaintext rows from a pre-encryption database are not migrated (Render's disk is ephemeral). `member_pii` is dropped and recreated, and legacy plaintext files are no longer served.
