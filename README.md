# Noticed

A shared board for the invisible labour of running a household. Noticed now includes its own backend: one self-hosted Next.js process and one SQLite database, with no Supabase or paid database dependency.

## Included backend

- Email/password accounts with bcrypt password hashes
- Opaque HTTP-only sessions whose secrets are stored only as SHA-256 digests
- Membership-scoped households and items
- Owner-only, one-time invitations stored as hashes and expiring after seven days
- Idempotent offline capture retries using per-user client nonces
- Item, invitation, authentication, and legacy-migration rate limits
- Owner-only household audit records
- Deletion trail that survives household removal (`GET /api/households/:id/history`)
- Household-consistent research assignment
- Automatic, transactional SQLite migrations
- Same-origin mutation checks and secure production cookies
- Privacy-safe structured API diagnostics with request correlation IDs

The authorization boundary is the server. Every household query proves the signed-in user's membership; owner operations additionally prove the `owner` role. Household identifiers and invitation URLs are not treated as authorization.

## Local development

Requirements: Node.js 22.13 or newer.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. The database is created automatically at `data/noticed.db` unless `NOTICED_DATABASE_PATH` points elsewhere.

## Verification

```bash
npm run lint
npm run type-check
npm run test:app
npm run test:security
npm run build
npm run test:e2e
```

`npm test` is a shortcut for the two fast suites (`test:app` + `test:security`). The browser journey (`test:e2e`) needs Playwright browsers and a dev server, so CI runs it separately.

`test:security` uses a fresh in-memory SQLite database and verifies password/session hashing, invitation consumption, household isolation, idempotent writes, resolution provenance, audit visibility, deletion-trail survival, and stable study assignment.

## Self-host with Docker

```bash
docker compose up -d --build
```

The `noticed_data` volume persists the database. Put HTTPS in front of the service in production; Caddy or another reverse proxy can handle certificates. Set `NOTICED_APP_ORIGIN` when the public origin differs from the origin Next.js sees behind the proxy.

This SQLite deployment intentionally supports one application instance. Multiple replicas cannot safely share a local SQLite volume; move the same service layer to PostgreSQL before horizontally scaling. Serverless deployments with ephemeral filesystems (including a default Vercel Functions deployment) are not a supported persistence target for this backend; use the Docker/self-hosted path or move the service layer to durable PostgreSQL first.

Sessions are deliberately long-lived (30 days, `httpOnly` cookie, secret stored only as a SHA-256 digest) so a shared household board does not log both partners out mid-week. Sign-out revokes the current session row immediately; changing the session lifetime means editing `SESSION_DAYS` in `src/app/api/[...path]/route.ts` and re-reading the "Authorization boundary" section above.

Legacy household-code claiming (`POST /api/households/claim-legacy`) is disabled unless `NOTICED_ENABLE_LEGACY_CLAIM=1` is set, and is limited to five attempts per account per hour plus ten attempts per candidate code per hour. Remove the variable once a migration window closes.

## Backups

Create a transactionally safe SQLite backup with:

```bash
npm run backup
```

For Docker:

```bash
docker compose exec noticed npm run backup
```

The command uses SQLite `VACUUM INTO`, verifies the result with `PRAGMA quick_check`, and writes timestamped copies to `data/backups/` by default. In Docker that directory is inside the persistent `noticed_data` volume. Set `NOTICED_BACKUP_DIR` to write somewhere else.

Copy verified backups off the application host as part of your deployment routine, and periodically prove that a backup can be restored. Do not copy only the live `noticed.db` file while WAL writes may be in progress.

## Operations and diagnostics

API failures and requests taking at least one second emit one structured JSON line. Diagnostics contain only a bounded route label, HTTP method/status, error code, duration, error class for unexpected failures, and a generated request ID. They do not include household/item identifiers, emails, invite tokens, request bodies, or capture text. Every API response also includes an `X-Request-ID` header for correlation.

## Migrating existing Supabase data

See [MIGRATING_FROM_SUPABASE.md](./MIGRATING_FROM_SUPABASE.md). Do not cancel the old project until users, memberships, households, items, and a restored backup have been verified.

## Product scope

Noticed stays deliberately small: no scores, leaderboard, assignments, due dates, or push notifications. New accounts are intentionally limited to one two-person household so the product stays a shared-memory tool rather than a group task manager. Categories and longer-term patterns are inferred on-device from household data. The weekly review, invisible-work memory panel, quiet forecast, and kind-of-work breakdown remain local product features; the backend only synchronizes the household record and enforces access.


### Kind of work

Categories answer what a capture was about. The kind-of-work layer answers what it took: **anticipation**, **working it out**, **deciding**, or **keeping track**. Anticipation and keeping track are the least visible because they often leave nothing tangible behind.

This layer is deliberately conservative. Unclear captures stay unclassified; distribution claims require at least eight classified captures and five captures per person. Stable user ids keep same-name household members separate, and ambiguous same-name comparisons are not surfaced as person-to-person claims. The output remains an observation and a conversation starter, never a score or assignment.
