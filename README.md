# Noticed

A shared board for the invisible labour of running a household. Noticed now includes its own backend: one self-hosted Next.js process and one SQLite database, with no Supabase or paid database dependency.

## Included backend

- **Google sign-in** and email/password accounts (bcrypt hashes), backed by
  one `users` row either way — signing in with Google using the address of an
  existing password account links the two rather than making a second one
- Auth.js (NextAuth v5) sessions: signed, httpOnly `SameSite=Lax` JWT cookies
  capped at 30 days, resolved against a live user row on every request
- Membership-scoped households and items
- Owner-only, one-time invitations stored as hashes and expiring after seven days
- Idempotent offline capture retries using per-user client nonces
- Item and invitation rate limits
- Owner-only household audit records
- Household-consistent research assignment
- Automatic, transactional SQLite migrations
- Same-origin mutation checks and secure production cookies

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

`test:security` uses a fresh in-memory SQLite database and verifies password
hashing, Google account creation/linking, invitation consumption, household
isolation, idempotent writes, resolution provenance, audit visibility, and
stable study assignment.

## Sign-in

`AUTH_SECRET` is required in production — generate one with
`openssl rand -base64 32`. Every session is rejected without it.

Google is optional; the button only appears when it is configured. To enable
it, create an OAuth 2.0 Client ID (type: *Web application*) in the
[Google Cloud console](https://console.cloud.google.com/apis/credentials), add
`http://localhost:3000/api/auth/callback/google` as an authorised redirect URI
(in production, `https://<your-domain>/api/auth/callback/google`), and set
`AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.

An account created through Google has no usable password until one is set:
`password_hash` holds an unusable sentinel that can never match any input.

## Self-host with Docker

```bash
docker compose up -d --build
```

The `noticed_data` volume persists the database. Put HTTPS in front of the service in production; Caddy or another reverse proxy can handle certificates. Set `NOTICED_APP_ORIGIN` when the public origin differs from the origin Next.js sees behind the proxy.

This SQLite deployment intentionally supports one application instance. Multiple replicas cannot safely share a local SQLite volume; move the same service layer to PostgreSQL before horizontally scaling.

## Backups

Back up `/app/data/noticed.db` from the Docker volume. For a live instance, use SQLite's online backup API or `VACUUM INTO` rather than copying only the main file while WAL writes may be in progress. Test a restore before relying on the backup.

## Migrating existing Supabase data

See [MIGRATING_FROM_SUPABASE.md](./MIGRATING_FROM_SUPABASE.md). Do not cancel the old project until users, memberships, households, items, and a restored backup have been verified.

## Product scope

Noticed stays deliberately small: no scores, leaderboard, assignments, due dates, or push notifications. Categories and longer-term patterns are inferred on-device from household data. The weekly review, invisible-work memory panel, and quiet forecast remain local product features; the backend only synchronizes the household record and enforces access.
