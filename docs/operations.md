# Running Noticed in production

Noticed stores households in a single local SQLite file. This document is
honest about what that does and does not give you, because the failure mode
of pretending otherwise is a household discovering their captures are gone.

## The one thing to understand first

`NOTICED_DATABASE_PATH` points at a file on a disk you control. That file is
the entire product. There is no replica, no managed database, and no second
copy of a household.

Consequences, stated plainly:

- **The database is durable only if the volume under it is durable.** On an
  ephemeral container filesystem, an ephemeral platform disk, or an SSD with no
  backup, this data is temporary. If your platform can evict the disk, so can
  your users.
- **The database is single-instance.** SQLite serialises writes. Running two
  app processes against one file on a network filesystem will corrupt it or
  deadlock; SQLite locking assumes a local filesystem with working POSIX or
  Windows file locks. Do not run two replicas against one volume, and do not
  put the file on NFS.
- **Scale assumption.** This suits a two-person household product with a small
  number of households. It is not a multi-tenant SaaS data layer. When that
  changes, the data layer is what gets replaced, not the product logic.

## Minimum viable production setup

1. A **persistent volume** for `data/`, sized for the database plus WAL.
2. **One** app process, or a process manager that guarantees exactly one.
3. **TLS terminated in front** of the app. Cookies are `HttpOnly` and
   `SameSite=Lax`, and `Strict-Transport-Security` is set in production, but
   neither substitutes for TLS.
4. **Scheduled backups** to somewhere off that volume (see below).

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `NOTICED_DATABASE_PATH` | yes | Path to the SQLite file. Defaults to `./data/noticed.db`. |
| `NOTICED_APP_ORIGIN` | behind a proxy | The public origin, used by the same-origin guard. Without it, a proxy that rewrites the host will make every write look cross-origin. |
| `NOTICED_BACKUP_DIR` | no | Where `npm run backup` writes. Defaults to `<db dir>/backups`. |
| `NOTICED_ENABLE_LEGACY_CLAIM` | no | v1 household-code claiming. Off by default. Leave it off unless you are actively running a migration window. |

## Backups

```bash
npm run backup            # VACUUM INTO a new file, then quick_check it
npm run backup:verify --  # path/to/backup.db
```

`npm run backup` uses `VACUUM INTO`, which takes a consistent snapshot without
blocking writers, and refuses to overwrite an existing backup.

`npm run backup:verify` is the step people skip. It re-opens the file, runs
`integrity_check`, and asserts that the tables **and columns** the running
code expects are present. That last part matters: a backup taken before a
migration opens perfectly happily and then fails at the first request after a
restore. Verification should run on a schedule, against the newest backup,
not once after setup.

A reasonable schedule: hourly backups, keep 24 hourly and 7 daily, and copy
them off the machine. A backup that lives on the same disk as the database is
not a backup.

## Restore

Restores should be rehearsed. The procedure:

```bash
# 1. stop the app
# 2. keep the current file, do not delete it
mv data/noticed.db data/noticed.db.broken
# 3. put the backup in place
cp backups/noticed-<stamp>.db data/noticed.db
# 4. remove any stale WAL/SHM sidecars from the failed run
rm -f data/noticed.db-wal data/noticed.db-shm
# 5. verify before starting anything
npm run backup:verify -- data/noticed.db
# 6. start the app; migrations run automatically on boot
```

Step 5 is not optional. Step 6 is safe: migrations are applied
transactionally on startup and tracked in `_migrations`, so a restore that is
behind the code will catch up, and one that is ahead will simply wait for the
migration that references it.

## Migrations

- Migrations are plain `.sql` files in `backend/migrations/`, applied in
  filename order inside `BEGIN IMMEDIATE`, and recorded in `_migrations`.
- **Append a new file. Never edit an applied one.** An edited migration has
  already run somewhere and will never re-run, so the two copies diverge
  silently.
- New columns must be nullable or have a default, because existing rows will
  not have them. Every migration added in this pass follows that rule.
- Schema changes are additive. Removing or renaming a column is a two-step
  change across two releases, not one.

## Upgrades and rollback

Code and schema move together in one deployment, which makes rollback easy
to reason about:

- **Safe:** roll the binary back. A migration that only added a nullable
  column leaves an unused column behind, which the previous code ignores.
- **Not safe:** rolling back *past* a migration that dropped or transformed
  data. Those need a restore from backup, not a binary swap.

So: the rule for this codebase is that migrations stay additive, which keeps
`git revert` a legitimate rollback path for the common case.

## Health checks

`GET /api/health` runs `SELECT 1` against the database and returns
`{ "status": "ok", ... }`. Use it for readiness: it fails when the database
file is unreadable, the disk is full, or the process cannot open the store —
all of which otherwise present as a running-but-broken app.

- **Liveness:** the process is up and the port accepts connections.
- **Readiness:** `GET /api/health` returns 200.

`compose.yml` wires the readiness check into Docker's `healthcheck` against
that endpoint.

Watch disk space on the volume. WAL grows under sustained writes, and a full
disk fails writes with a confusing error rather than a clear one.

## Security posture in production

Set in `next.config.ts`, and applied to every route:

- `Content-Security-Policy` with `default-src 'self'`, `connect-src 'self'`,
  `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`,
  `script-src-attr 'none'`.
- `Strict-Transport-Security` (production only, where TLS is assumed).
- `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`,
  `Permissions-Policy`, and cross-origin isolation headers.

Known residual risk, not hidden: `script-src` still carries
'unsafe-inline' because Next's App Router inlines hydration. It cannot be
removed without per-request nonces and a different rendering path. What the
policy still prevents is the ordinary case — an injected `<script>` tag with
no nonce is blocked, and `script-src-attr 'none'` blocks inline event
handlers outright. Do not weaken this policy without re-reading this section.

## What is deliberately not implemented

**Password recovery.** `src/lib/server/recovery.ts` defines the seam and the
token storage (`password_reset_tokens`, migration 004), but recovery is
**off**: `recoveryEnabled()` returns false until a transport is registered
and `NOTICED_RECOVERY_FROM` is set. `POST /api/auth/recovery` answers 202
uniformly whether or not the address exists, and `POST`
`/auth/recovery/complete` returns 501.

This is on purpose. A recovery flow that cannot send mail would be a dead
end for anyone who has lost their password, which is worse than one that is
visibly absent. When you add a provider, register a transport and set the
variable; nothing else needs to change.
