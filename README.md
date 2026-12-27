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

`test:security` runs every TypeScript suite under `tests/` (the browser specs in `tests/e2e` are excluded by `vitest.config.mts`). The suites use a fresh in-memory SQLite database (plus one temp-file upgrade check) and verify password/session hashing, invitation consumption, household isolation, idempotent writes, resolution provenance, audit visibility, deletion-trail survival, stable study assignment, password recovery, and the product metrics.

## Self-host with Docker

```bash
docker compose up -d --build
```

The `noticed_data` volume persists the database. Put HTTPS in front of the service in production; Caddy or another reverse proxy can handle certificates. Set `NOTICED_APP_ORIGIN` when the public origin differs from the origin Next.js sees behind the proxy.

This SQLite deployment intentionally supports one application instance. Multiple replicas cannot safely share a local SQLite volume; move the same service layer to PostgreSQL before horizontally scaling. Serverless deployments with ephemeral filesystems (including a default Vercel Functions deployment) are not a supported persistence target for this backend; use the Docker/self-hosted path or move the service layer to durable PostgreSQL first.

**About the failing "Vercel" commit status:** this repository is connected to an account-level Vercel GitHub integration (`henry-4da4`) that posts a status on every commit. It reports "Deployment was blocked" because this project is deliberately not deployed to Vercel — the single-instance SQLite model above cannot work there. The red status is that integration declining an unsupported target, not a build failure; the authoritative gate is the GitHub Actions workflow in `.github/workflows/`. Disconnecting the Vercel integration for this repository (Vercel dashboard → Settings → Git) removes the status entirely and is the recommended cleanup — it lives in the Vercel account, so it cannot be fixed from this repository.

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

Prove it with:

```bash
npm run backup:verify -- data/backups/noticed-<stamp>.db
```

That re-opens the file, runs `integrity_check`, and asserts that the tables **and columns** the running code expects are present — which catches the case where a backup taken before a migration opens cleanly and then fails at the first request after a restore.

See [docs/operations.md](./docs/operations.md) for the full picture: durability of the volume, single-instance constraints, restore rehearsal, migration and rollback rules, health checks, and the security headers set in production.

## Operations and diagnostics

API failures and requests taking at least one second emit one structured JSON line. Diagnostics contain only a bounded route label, HTTP method/status, error code, duration, error class for unexpected failures, and a generated request ID. They do not include household/item identifiers, emails, invite tokens, request bodies, or capture text. Every API response also includes an `X-Request-ID` header for correlation.

## Product signals

To answer whether Noticed works as a product — do households come back, do both partners contribute, is the weekly review used, is attribution used at all — the server keeps `product_signals` (migrations 005–006): an event name from a closed set, a timestamp, and a member seat (0 or 1) derived server-side from the household's membership order.

These rows are **pseudonymous and content-minimised**, not anonymous: each row keys on `household_id`, which joins to the households table, so the rows are traceable back to a household by someone with database access. What they never contain is capture text, names, emails, or any free-text column — the schema has no column that could hold content. The member seat carries no account detail and is meaningless outside its household; its one purpose is letting "did both people use it?" be answered from evidence rather than inferred from timing.

Weekly review events are idempotent per household, seat and week, so retries and re-renders cannot inflate engagement. Signal rows older than 90 days are folded into `product_signal_monthlies` — month-scoped counts with no household identifier — and pruned, so long-run trends survive household deletion precisely because aggregates can no longer be joined to one. The optional check-in answers never leave the device that entered them; only the fact that a check-in was submitted is counted.

What the signal table deliberately cannot answer — who the partner is, what anything said, whether a partner merely read the board, whether two seats are two people — is listed in `src/lib/server/productMetrics.ts` alongside every metric definition. Those questions are not approximated.

Every metric has a stated denominator in that same file: onboarding completion, partner-join conversion, household activation, first capture, first partner capture, both-member activation, D7/D14/D28 retention, weekly review engagement and completion, attribution adoption, and repeat capture usage.

## Migrating existing Supabase data

See [MIGRATING_FROM_SUPABASE.md](./MIGRATING_FROM_SUPABASE.md). Do not cancel the old project until users, memberships, households, items, and a restored backup have been verified.

## Product scope

Noticed stays deliberately small: no scores, leaderboard, assignments, due dates, or push notifications. New accounts are intentionally limited to one two-person household so the product stays a shared-memory tool rather than a group task manager. Categories and longer-term patterns are inferred on-device from household data. The weekly review, invisible-work memory panel, quiet forecast, and kind-of-work breakdown remain local product features; the backend only synchronizes the household record and enforces access.

### What the board knows, and what it does not

The database records exactly three facts about a thing's life — two about finishing it, one about who has it right now:

| Column | Means |
| --- | --- |
| `noticed_by` / `created_by` | who **wrote it down** |
| `resolved_by` | who **marked it done** |
| `resolution_scope` | who **actually did it** — only if the household said so |
| `carried_by_user_id` | who says they **have it right now** — self-declared, only |
| `retracted_at` | when its capturer **withdrew** it — the row stays, every panel ignores it |

"Marked done" is **not** "handled". One person very often marks a thing done that the other actually did, so the two marks are separate: capturing says *"this exists"*, marking done says *"this is dealt with"*, and who did it is a third, entirely optional answer.

That optional answer is the **Me / Partner / Together / Not sure** control that appears once an item is done. It is one tap, never required, and creates no task, deadline or assignment. Its only purpose is to let Noticed eventually say something *true* about who is carrying what; without it, the product can only talk about who wrote a thing down, and says so.

Any person-level claim about who is **doing** work is gated on `attributionEvidence(...).canComparePeople` — at least three attributed items for each of two people. Households that never use the field simply never get those claims, and nothing else about the product changes.

### Carrying is self-declared, and that is the whole design

`carried_by_user_id` answers a question the other three columns cannot: *is anyone on this right now?* It is the only forward-looking ownership fact in the product, and its scope is enforced by what the code refuses to do rather than by what it does:

- **Nobody can carry on anyone else's behalf.** `setItemCarriedBy(db, userId, itemId, carrying)` takes no target and no due date. There is deliberately no sibling operation that names somebody else, anywhere in the codebase or the API. That absence is what makes a rota, a chore chart or an assignment tool impossible through this surface rather than merely unavailable in the UI.
- **It is cleared, never accumulated, when an item is marked done.** Carrying is a statement about the present tense; a closed item has no present. This is also what keeps it from reading as "this person is still doing it" when they are not.
- **It never becomes a metric.** Using it records a bare `item_carried` event with the acting member's seat — never a per-person count, which would turn the column into a fairness meter.
- **It is voluntary and reversible in one tap.** Nobody is notified, nagged, or tracked for *not* taking something on.

The weekly review reports carries as coverage ("3 of 8 open things have someone on them"), never as a comparison between the two partners. The split is already visible on each row, where a person put themselves there; the product does not rank it for them.

### Retracting a capture that was wrong

Noticed had no way to take a capture back. The only edits available both make a *claim* — marking something done asserts the work happened, reopening asserts it is still outstanding — so a typo, a mis-capture or a note one partner did not mean to publish stayed on the board permanently and quietly coloured the rhythm engine, the weekly review and the attribution evidence.

Every derived surface treats every row as true, so this was not cosmetic. "bin rota" for "bins rota" or a thing captured on autopilot that never happened would have counted towards open load forever.

**"That wasn't right"** on your own open capture is the missing verb. It is shaped so it cannot become anything else:

- **Self-only.** You can withdraw what *you* captured, never your partner's. One person cannot quietly remove the other's observations. Enforced server-side, not by hiding a button.
- **Retraction, not deletion.** The row is kept and excluded from every derived surface, so the history of what the household was asked about is never rewritten underneath the person who read it.
- **Open-only.** A closed item is the review's memory of work that happened; letting it be retracted would erase the fact that it was ever finished.
- **Reversible by the same person.** A correction is not a verdict, so undoing a mistaken retraction must not itself need a correction.
- **No target parameter.** `setItemRetracted(db, userId, itemId, retracted)` takes no assignee and no due date, so it cannot grow into an administrative tool.

It records no product signal: how often a household retracts is a fact about its honesty habits, not a measure of the product, and a rate here would invite optimising the wrong thing.

### Unresolved household load

The weekly review's second step answers "what is still open", counted across the **whole** board rather than only this week. That distinction is deliberate and was a real reporting gap: the previous `stillOpen` count only counted captures made in the current week, so a household carrying a backlog of week-old loose ends was told "2 still are open" every week and never saw the rest.

`src/lib/loadState.mjs` now counts every open, confirmed item, orders them oldest-first (age is the most useful thing about an open thing, and newest-first is what hid it), and splits them by whether anyone has said they are on them. Age is reported as duration only — "open for 4 weeks", never "you left this for 4 weeks". An empty board produces no sentence at all rather than a reassuring one, and a one-person household is never prompted to redistribute, because there is nobody to redistribute to.

Three honesty bugs lived in that one sentence and are now fixed and guarded by tests:

- It used to count carried items from a *different population* than the one it counted open items from, so a clock-skewed row could produce the nonsense "2 things are still open. 2 of them have nobody on them yet, while 1 thing does." Carried is now counted from the same rows, so the arithmetic always closes.
- Age was measured in rolling seven-day windows while everything else measured calendar weeks. In the first hours of a new week that made an item open since Sunday report "since this week" *and* sort as the newest thing on the board. Both now count the same weeks.
- **Any open row dated even slightly ahead of the review's clock was discarded as clock-skewed.** `created_at` is stamped at capture while the review's clock is read at render, so the two routinely differ by a fraction of a second — 176ms, measured in a browser. The effect was the whole panel reading "Nothing is open right now." about a thing captured seconds earlier, on the one screen the product asks people to trust. A gap under `CLOCK_SKEW_TOLERANCE_MS` is now treated as *now*; real skew, hours or days out, is still refused, which is what that guard was for.

The board deliberately does **not** repeat the count or fold finished rows away. Both were tried: hiding marked-done rows made the board disagree with the review about what happened, and a shorter version of a sentence the review already prints in full is exactly the drift this codebase exists to prevent. The rows carry their own state and age; the review states the load once, completely.

### Several things listed at once

Pasting a list into the capture box used to store it as one row, which CSS then collapsed into the unreadable single line "bins out school form milk" — silently discarding two of the three things someone had just noticed. Capture now splits a list into separate captures using `splitCapturedEntries`, the same rule the recall ritual has always used for its own list input. One rule, two callers, so the two surfaces cannot disagree about the same string.

### One-tap re-capture

Re-noticing a recurring responsibility used to mean retyping it. `src/lib/recapture.mjs` offers the last few rhythms — seen at least twice, seen within four weeks, drawn from the same shared engine every other recurrence surface uses — as single taps above the capture box, in the household's own most recent wording. Nothing is created until a tap, nothing is due-dated, and a household that ignores every chip loses nothing.

A chip is withheld when that responsibility is **already sitting open on the board**, using the engine's own `sameResponsibility` matcher. Without that check the feature manufactured the duplicates it exists to prevent: tapping "bins" while a bins row was already open created a second row, which inflated the open-load count and invited the review to raise the same job twice.

### One rhythm engine

The weekly digest, invisible-work memory, quiet forecast and monthly patterns all derive recurrence from a single deterministic engine (`src/lib/rhythm.mjs`). No surface clusters on its own; a test enforces this, because two surfaces with separate matchers are two surfaces that will contradict each other about which responsibilities recur. The engine is pure text matching — no network, no model, no storage — and is stamped with `rhythm-v1` so a research record remembers which engine produced it.


### Kind of work

Categories answer what a capture was about. The kind-of-work layer answers what it took: **anticipation**, **working it out**, **deciding**, or **keeping track**. Anticipation and keeping track are the least visible because they often leave nothing tangible behind.

This layer is deliberately conservative. Unclear captures stay unclassified; distribution claims require at least eight classified captures and five captures per person. Stable user ids keep same-name household members separate, and ambiguous same-name comparisons are not surfaced as person-to-person claims. The output remains an observation and a conversation starter, never a score or assignment.
