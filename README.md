# Noticed

A shared board for the invisible labor of running a household. Log the
things you notice need doing — no assigning, no due date, and never any
tagging: common categories like school, health, or home are inferred on-device
from the words you typed — and you see it side by side, once a week, with what
your partner noticed and what actually got resolved, plus a quiet forecast of
what may surface next.

## Security model

Noticed uses Supabase Auth email/password accounts. A signed-in user can see
only households where `household_memberships.user_id = auth.uid()`; the
browser never authorizes access by household code, UUID, or local storage.

Household creation is an authenticated RPC that atomically creates the
household and its owner membership. Owners can create one-time invitation
links. Invitation tokens have 256 bits of entropy, are stored only as SHA-256
digests, expire after seven days, and can be revoked. Accepting an invitation
requires an authenticated account and creates a member row.

Items are protected by membership-derived RLS for select/insert/update; browser
deletion is deliberately disabled because Supabase Postgres Changes cannot
filter delete events by column. Their `household_id` and `created_by` values are immutable on update. The
Realtime publication is not treated as a security boundary: Supabase
evaluates the same RLS visibility for each Postgres Changes event, and the UI
also refreshes membership state so removal takes effect without relying on
client state.

## Setup

```bash
npm install
cp .env.example .env.local
```

1. Create a project at [supabase.com](https://supabase.com).
2. Enable email/password signups in Authentication → Providers. Keep email
   confirmation enabled in production.
3. For a new database, run `supabase/schema.sql` in the Supabase SQL editor
   or apply it through the Supabase CLI.
4. For an existing v1 database, run the same idempotent schema once during a
   maintenance window. It copies the old `households.code` into an internal
   `legacy_code` column, removes its `NOT NULL` requirement, and keeps old
   items in place. Each existing household must then be claimed once by an
   authenticated user through the “Migrate an existing household code” flow;
   the first claim creates the owner membership and permanently locks that
   legacy claim. New households never use a code.
5. Add the project URL and anon public key to `.env.local`:

```
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

6. Enable Realtime for `public.items` in Database → Replication. Realtime is
   optional for correctness; the app polls every 20 seconds as a fallback.

```bash
npm run dev
```

## Verification

```bash
npm run lint
npm run type-check
npm run test:app        # static guarantees + reliability unit tests
npm run test:db         # pgTAP isolation + governance suites (Supabase CLI)
npm run test:security   # two-client Postgres/Realtime adversarial suite
npm run build
npm run test:e2e
```

`test:db` runs `supabase/tests/household_isolation.sql` and
`supabase/tests/governance.sql` when the Supabase CLI is installed.
`test:security` runs the two-client Postgres/Realtime adversarial suites when
`SUPABASE_TEST_URL`, `SUPABASE_TEST_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` point at a disposable project. Full E2E account
coverage additionally uses `E2E_TEST_EMAIL` and `E2E_TEST_PASSWORD`.

`.github/workflows/noticed.yml` runs all of the above as blocking merge
gates, including applying the migration twice against a live local stack to
prove idempotence.

## Migrations and recovery

`supabase/schema.sql` is the canonical schema; the file in
`supabase/migrations/` must stay a byte-identical copy (an application test
enforces this). The schema is idempotent by construction — policy drop
guards, `if not exists` DDL, and guarded publication membership — so it can
be re-applied to recover from a partially applied migration. To roll back a
bad release, redeploy the previous app version; the schema is additive and
keeps v1-era data intact. Household deletion intentionally purges that
household's audit history with it; there is no server-side undo beyond
restoring the project from Supabase backups.

## Product scope

The weekly in-app view remains deliberately small: no scores, leaderboard,
notifications, or historical analytics. Category labels are inferred locally
from each item's own words (`src/lib/categories.mjs`) — pure keyword matching,
no model call, no manual tagging, and unmatched items simply carry no label.

The review panel adds month-scale patterns (`src/lib/patterns.mjs`), all
derived on-device from the household's own history: which themes one person
keeps noticing (or noticing *and* closing alone), how evenly sharing moved
compared with last month, quiet hand-offs finished by someone other than the
person who noticed, recurring responsibilities that bounce back after being
marked done, and open captures that mention a concrete upcoming day. Each
pattern is a plain observation with a copyable conversation starter — never a
score, ranking, or assignment; redistribution stays a conversation between the
people involved.

The invisible-work memory panel adds a second, deliberately different loop.
It detects free-text topics that recur across separate weeks (for example,
checking school requirements or resetting supplies on a Sunday). When the
other household member has resolved work this week, their handled rows stay
tucked away until the reviewer answers **“What do you think was handled this
week?”** Noticed then reveals the record and shows what was remembered, what
was easy to miss, and any extra details the reviewer named. This is a gentle
memory reflection rather than a score; the weekly answer is kept in that
browser (`src/lib/memory.ts`) so it can be repeated without adding another
account surface.

The quiet forecast adds the anticipatory half of that promise. From recent
captures that have appeared across multiple weeks, it projects a small,
seven-day horizon of what may quietly land next (`src/lib/forecast.mjs`). Each
signal shows its evidence and usual weekday, plus a copyable conversation
starter — never a deadline, assignment, notification, or automatically-created
task. While a memory check is waiting, the forecast also excludes the hidden
handled rows so the reveal stays genuinely gated.

An optional weekly check-in (`src/lib/reviewPulse.mjs`, two questions, 0–3)
lets a household track clarity and follow-through over time on their own
device — the repeated measure for "does this actually help". It is never
synced, never analysed, and exportable as text. There are deliberately no
push notifications: none exist to mute, and none add mental load.

## Evidence and validation

**Implemented:** Noticed can securely surface evidence-backed patterns in
recorded household noticing and resolution behaviour — concentration,
solo-carry, share-balance trends, quiet hand-offs, bounced recurring
responsibilities, upcoming load, and a conservative seven-day forecast of
recent rhythms. Every pattern is inspectable: the review shows the per-person
counts behind each claim.

**Measured:** an optional weekly check-in (two 0–3 self-reports plus a
deterministic awareness question answered *before* patterns are revealed)
records repeated measures on-device (`src/lib/reviewPulse.mjs`), sequenced
into a study timeline with missing weeks preserved as missing
(`src/lib/study.mjs`, `noticed-review-v2`).

**Not yet known:** whether using the weekly review actually improves
awareness. Sample gates (0–2 weeks: no claim; 3–5: early pattern only; 6+:
longitudinal summary) and dual-measure conclusions are enforced in code;
conclusions describe within-household change alongside the intervention and
are not causal claims. No prospective multi-household study has run.

Research-safe export (`buildResearchExport`) contains versions, week states,
and self-report values only — a source test poisons records with raw item
text and household names and proves they cannot reach the export.

Authentication, membership, invitation, and revocation exist only to make that
shared board safe to use.
