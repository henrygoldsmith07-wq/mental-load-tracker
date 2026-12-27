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
npm run backup                            # VACUUM INTO a new file, then quick_check it
npm run backup:verify -- path/to/backup.db # integrity_check + expected schema
```

`npm run backup` uses `VACUUM INTO`, which takes a consistent snapshot without
blocking writers, and refuses to overwrite an existing backup.

`npm run backup:verify` is the step people skip. It re-opens the file, runs
`integrity_check`, asserts that the tables **and columns** the running code
expects are present, and checks that every migration shipped in
`backend/migrations/` is recorded in the backup's `_migrations` table. That
last part matters: a backup taken before a migration opens perfectly happily
and then fails at the first request after a restore — including a migration
that only widens a CHECK constraint (012 added the `household_renamed` and
`account_password_changed` audit actions), which leaves every table and column
in place. Verification should run on a schedule, against the newest backup,
not once after setup.

A reasonable schedule: hourly backups, keep 24 hourly and 7 daily, and copy
them off the machine. A backup that lives on the same disk as the database is
not a backup.

### Backups under Docker Compose

The runtime image carries `scripts/` and `package.json`, so the same commands
work inside the container. The database and backups live under `/app/data`
inside the `noticed_data` volume, which is **not** a host-relative `data/`
directory:

```bash
docker compose exec noticed npm run backup
docker compose exec noticed npm run backup:verify -- /app/data/backups/noticed-<stamp>.db
# copy a verified backup out of the volume onto the host:
docker compose cp noticed:/app/data/backups/noticed-<stamp>.db ./noticed-<stamp>.db
```

If the path above is wrong for a given deployment, inspect the volume rather
than guessing: `docker compose exec noticed sh -c 'ls -la /app/data /app/data/backups'`.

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

Step 5 is not optional for a backup taken by the CURRENT code: it catches a
file that opens cleanly but is missing a column the first request will need.

For a backup from an OLDER version, step 5 can fail for a legitimate reason:
the verifier checks the schema the running code expects (for example
`carried_by_user_id`, `retracted_at` and `responsibility_carries`), which an
old file does not yet have. That is not evidence of corruption. Do not abort a
valid old restore on that result — start the app (step 6), let the transactional
migrations catch the file up, then run `npm run backup:verify` against a NEW
backup taken by the current code. Step 6 is safe: migrations are applied
transactionally on startup and tracked in `_migrations`, so a restore that is
behind the code will catch up, and one that is ahead will simply wait for the
migration that references it.

Under Docker Compose the same steps happen inside the volume, not on the host.
With the app stopped, use `docker compose cp` to put the backup into the
container at `/app/data/noticed.db`, remove stale sidecars with
`docker compose exec noticed sh -c 'rm -f /app/data/noticed.db-wal /app/data/noticed.db-shm'`,
then start the app and verify a fresh backup as above.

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

## Continuous integration

Every push runs the same six checks a contributor runs locally: lint,
type-check, the app suite, the security suite, a production build, and the
end-to-end suite. The workflow emits one check, `verify`, which runs all six.

**These checks are not currently running.** GitHub Actions fails every job
within a couple of seconds with a billing message — *"the job was not started
because recent account payments have failed or your spending limit needs to
be increased"* — which is a problem with the account rather than with the
code. The job never starts: it reports a failure with zero steps and no log.
Nothing in this repository can fix it: it needs the account owner to settle
the outstanding invoice or raise the spending limit in the repository's
billing settings.

**What that costs, stated plainly.** `verify` is red on every commit, for a
reason that has nothing to do with the code. It is not currently gating
anything, either. The repository's protection settings cannot even be read
on this plan — `GET /branches/main/protection` answers *"Upgrade to GitHub
Pro or make this repository public to enable this feature"* — and the two
most recent pull requests (#21 and #22) were both merged with `verify` red.
So today the guarantee comes from the contributor's own run, not from the
platform, and the platform cannot be relied on to catch a regression.

Until the billing is settled, work is merged only after the same six checks
have been run by hand, and their results are recorded in the pull request so
the evidence is not lost. A red `verify` on a commit is not a signal about
that commit, and should not be read as one.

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

## Telemetry retention

Product signals (`product_signals`) are pseudonymous and content-minimised —
a fixed event name, a member seat (0 or 1 within one household), a week key
and a timestamp, keyed to `household_id`. See `README.md` and
`src/lib/server/signals.ts` for what they do and do not measure.

They are retained on a simple schedule, and one call does the work:

- **Raw rows: 90 days.** Long enough for D28 retention and a run of weeks.
- **Then folded and pruned.** `foldAndPruneSignals()` copies the counts into
  `product_signal_monthlies` — month, name, seat, and a count, with no
  household identifier at all — and deletes the raw rows.
- **Aggregates survive deletion on purpose.** Because monthlies cannot be
  joined to a household, a household that deletes its data removes its raw
  rows (the foreign key cascades) while its contribution to long-run trends
  remains, unattributable. If that is not acceptable to an operator, the
  `product_signal_monthlies` table is empty at a `DELETE FROM`.
- **Study data stays separate.** Research export covers version and week
  state (see `docs/eval-protocol.md`) and is not derived from these rows.

Run the fold as a periodic housekeeping step alongside `npm run backup` —
`npm run signals:fold` (`scripts/fold-signals.mjs`). It is idempotent,
order-independent, and safe to run far more often than the retention window;
an empty database is not an error.

## Security posture in production

### Reverse proxy and per-IP rate limits

Put the app behind a TLS-terminating reverse proxy as described above. The
process-local rate limiter derives its per-IP bucket from the RIGHTMOST entry
in `X-Forwarded-For`, because a proxy that appends puts the address it actually
saw there; the leftmost entry is caller-controlled and is deliberately ignored.
If your ingress *replaces* the header with the single client address, that one
entry is used as-is. An attacker who controls the leftmost hop cannot mint
fresh buckets by changing it.

The per-IP buckets are a best-effort abuse control. The authoritative limits
on registration, login, invitations, account recovery and password changes
are keyed on the account, the email or a global counter, so a misconfigured
proxy cannot remove them. The limiter also caps its map at 2,000 keys and
evicts the oldest on overflow, so a stream of distinct addresses cannot grow
memory without bound.

Set in `next.config.ts`, and applied to every route:

- `Content-Security-Policy` with `default-src 'self'`, `connect-src 'self'`,
  `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`,
  `script-src-attr 'none'`.
- `Strict-Transport-Security` (production only, where TLS is assumed).
- `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`,
  `Permissions-Policy`, and cross-origin isolation headers.

Known residual risk, stated exactly: `script-src` carries `'unsafe-inline'`
because Next's App Router inlines hydration data, and **that means an injected
inline `<script>` element is permitted by this policy**. An earlier version of
this document claimed such an element was blocked; that was wrong. The header
is not the XSS defence — React's output encoding of household text is. What
the policy does enforce is that external scripts are same-origin only
(`'self'`), `connect-src 'self'` stops payloads exfiltrating to a third party,
and `script-src-attr 'none'` blocks inline event handlers outright.

A per-request nonce would close the inline-script gap, but it requires dynamic
rendering (`node_modules/next/dist/docs/01-app/02-guides/content-security-policy.md`),
and both `/` and `/board` are statically prerendered. Going dynamic to buy a
nonce is not worth losing the static shell on the two most-loaded routes. If
those routes ever become dynamic for other reasons, adopt a nonce via
`proxy.ts` at the same time. Do not weaken this policy without re-reading this
section.

## What is deliberately not implemented

**Password recovery.** `src/lib/server/recovery.ts` defines the seam and the
token storage (`password_reset_tokens`, migration 004), but recovery is
**off**: `recoveryEnabled()` returns false until a transport is registered
and `NOTICED_RECOVERY_FROM` is set. `POST /api/auth/recovery` answers 202
uniformly whether or not the address exists, and `POST`
`/auth/recovery/complete` returns 501.

This is on purpose. A recovery flow that cannot send mail would be a dead
end for anyone who has lost their password, which is worse than one that is
visibly absent.

The flow is fully wired: `POST /auth/recovery` requests a token and
`POST /auth/recovery/complete` (body `{ token, newPassword }`) consumes it,
sets a freshly bcrypt-hashed password and revokes every existing session. While
recovery is off, the request still answers a uniform 202 (so the endpoint cannot
be used to enumerate accounts) and only the completion endpoint answers 501.
Enabling it takes a real transport and `NOTICED_RECOVERY_FROM`. Tokens are single-use, expire in one
hour, and are rate-limited by client and by token digest. Do not treat the
environment variable alone as the switch — no transport means no mail.
