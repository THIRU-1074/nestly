# Nestly

A multi-tenant CRM for PG (paying-guest) homes in India. One deployment serves many PGs; each PG's owner and managers run rooms, residents, rent, meals, complaints, expenses and stock from their phone, and residents handle their own meals, rent and requests.

Built on [Jolt](https://github.com/THIRU-1074/custom-Http-Server) (Java 21) with SQLite, and a React + TypeScript UI served by the same server.

## Features

**For residents**
- **Meals:** mark breakfast, lunch and dinner IN or OUT before the PG's cut-off, set a weekly pattern (e.g. office days → lunch off) and add leaves. The kitchen cooks only what will be eaten.
- **Rent:** see dues (rent, electricity, internet, extra charges), pay by UPI and upload the screenshot for the manager to verify.
- **Complaints:** raise one with a photo and follow it from open to resolved.
- **Menu:** this week's menu, polls on next week's dishes, and meal ratings.
- **Workspace and play area:** book desks, the meeting room or games by the slot; join tournaments with automatic brackets.
- **Chat:** PG-wide `#general`, owner/manager `#announcements`, and private 1:1 messages.

**For owners and managers**
- Members with invite codes, rooms and beds with AC/Non-AC kind and tags (attached bath, balcony, …), allotments and history.
- Rent generation and a verification queue for payment proofs.
- **Electricity (EB) and internet billing**, set per PG: included in rent (owner pays), metered per room from sub-meter readings, split equally, or a fixed amount per resident. Charges can apply to AC rooms only and are previewed before they are created.
- **Bills and expenses:** recurring bills (EB connection, fibre, water, gas, salaries) with monthly status, expenses with bill photos, and an income vs expense summary.
- **Inventory** of food and cleaning materials with purchases, usage, wastage and low-stock alerts.
- Kitchen dashboard with tomorrow's headcount per meal and plates saved; device approvals; audit log.

**For the platform admin**
- List PGs, suspend or reactivate them, and approve owners' device changes. No access to residents' personal data.

## Security model

- **Tenant isolation:** every query is scoped to the PG in the signed-in user's token. Another PG's ids return 404.
- **Roles:** platform admin, PG owner, PG manager, kitchen staff and resident, enforced on the server.
- **One device per account:** the browser holds a non-extractable ECDSA P-256 key and signs a server nonce at every sign-in. A new device waits for a manager's (or, for owners, the platform admin's) approval.
- **End-to-end encryption with owner-held keys:** residents' personal details, uploaded files (payment proofs, complaint photos, bill photos) and private chats are encrypted in the browser. Only the PG's owner and managers, and the person the data belongs to, can read them; the server and database hold ciphertext. Owners get a one-time recovery code at sign-up. Amounts, dates, names, meals, complaints text, expenses and inventory stay readable so billing and dashboards work.
- Short-lived access tokens in memory, rotating refresh tokens in an HttpOnly cookie (stored in SQLite), CSRF checks, rate limits, CSP and upload limits.

Read [PLAN.md](PLAN.md) section 10 for the encryption design and its honest limits (for example: the operator serves the web code, and lost keys plus a lost recovery code cannot be recovered).

## Run locally

Requirements: Java 21+, Maven 3.9+, Node 20+.

```bash
# Build the UI
cd web && npm ci && npm run build && cd ..

# Start the server with demo data on http://127.0.0.1:8080
export JWT_SECRET=change-me-to-at-least-32-characters-long
export DEMO_SEED=true
export ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=a-strong-admin-password   # optional
mvn -q compile exec:java -Dexec.mainClass=dev.thiru.nestly.Main
```

For UI work, run `npm run dev` in `web/` as well: Vite serves the UI on its own port and proxies `/api` to `localhost:8080`.

### Demo accounts

With `DEMO_SEED=true`, two PGs are seeded. All demo passwords are `nestly-demo`.

| Login ID | Role |
|---|---|
| SRV-0001 | Owner, Sunrise Residency |
| SRV-0002 | Manager |
| SRV-0003 | Kitchen staff |
| SRV-0004 – SRV-0009 | Residents |
| GRN-0001 | Owner of a second PG |

Each account is claimed by the first device that signs in with it. Sunrise meters electricity for AC rooms; the second PG includes electricity in rent and charges a fixed internet fee, so both billing policies can be seen.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `JWT_SECRET` | required | At least 32 characters. |
| `PORT` | `8080` | HTTP port. |
| `JOLT_BIND_ADDRESS` | `127.0.0.1` | The Docker image sets `0.0.0.0`. |
| `DB_URL` | `jdbc:sqlite:data/nestly.db` | SQLite database. |
| `STATIC_DIR` | `web/dist` | Built UI; skipped with a warning when missing. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | unset | Platform admin. Set both or neither; password at least 12 characters. |
| `DEMO_SEED` | `false` | Seed the demo PGs into an empty database. |
| `TRUST_PROXY` | empty | IPs/CIDRs whose `X-Forwarded-*` headers are trusted (Render: `10.0.0.0/8`). |
| `COOKIE_SECURE` | `false` | Always mark the refresh cookie `Secure`. Set `true` in production. |

## Tests

```bash
mvn -B -q test                      # Java tests (tenancy, roles, billing, encryption, chat SSE, …)
cd web && npm run lint              # TypeScript type check
node scripts/smoke.mjs              # End-to-end against a running server started with DEMO_SEED=true
node scripts/crypto-interop.mjs     # Java <-> WebCrypto envelope compatibility (after mvn compile)
```

## Deploy

The repo includes a multi-stage `Dockerfile` (Node builds the UI, Maven builds the server, a JRE image runs it) and a Render Blueprint, `render.yaml`. On Render, create a Blueprint from this repo and fill in `ADMIN_EMAIL` and `ADMIN_PASSWORD` when asked. The health check is `/api/health`.

Render's free plan has an ephemeral disk, so the SQLite database resets on every deploy or restart. `render.yaml` turns on `DEMO_SEED` for a public demo; set it to `false` for real use and give the service a persistent disk.

## Project layout

```
src/main/java/dev/thiru/nestly/
  Main.java, AppConfig.java     wiring, middleware, configuration
  core/, web/                   tenancy context, errors, audit, member views
  crypto/                       Java twin of the browser encryption format
  features/                     auth, members, rooms, rent, meals, menu, complaints, hubs,
                                tournaments, chat, utilities, finance, inventory, keys, …
  seed/                         demo data
src/main/resources/db/migrations   SQLite schema
web/src/
  api/types.ts                  API contract shared by server and UI
  crypto/                       browser encryption (WebCrypto)
  pages/, components/, styles/  UI
scripts/                        smoke test and crypto interop check
```
