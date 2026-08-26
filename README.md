# Noticed

A shared board for the invisible labor of running a household. Log the
things you notice need doing — no assigning, no due date, and never any
tagging: common categories like school, health, or home are inferred on-device
from the words you typed — and you see it side by side, once a week, with what
your partner noticed and what actually got resolved.

## Security model

Noticed uses Supabase Auth email/password accounts. A signed-in user can see
only households where `household_memberships.user_id = auth.uid()`; the
browser never authorizes access by household code, UUID, or local storage.

Household creation is an authenticated RPC that atomically creates the
household and its owner membership. Owners can create one-time invitation
links. Invitation tokens have 256 bits of entropy, are stored only as SHA-256
digests, expire after seven days, and can be revoked. Accepting an invitation
requires an authenticated account and creates a member row.

Items are protected by membership-derived RLS for select; direct inserts and
updates are additionally creator-scoped (`created_by = auth.uid()`), so one
member cannot rewrite another member's rows. Browser deletion is deliberately
disabled because Supabase Postgres Changes cannot filter delete events by
column.

Attribution is part of the threat model. The `items_enforce_integrity`
trigger rejects any browser write whose `noticed_by`/`noticed_by_color` do
not match the caller's own membership row, blocks later edits of those
columns, and refuses resolution metadata written outside
`set_item_resolved`. Patterns therefore measure recorded behaviour rather
than whoever can craft a row. Service/admin contexts (`auth.uid()` null)
bypass the attribution checks so migrations and test fixtures keep working.

Their `household_id`, `created_by`, `client_nonce`, and attribution values are
immutable on update. The Realtime publication is not treated as a security
boundary: Supabase evaluates the same RLS visibility for each Postgres Changes
event, and the UI also refreshes membership state so removal takes effect
without relying on client state.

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

The fast lane runs on every push and pull request:

```bash
npm run lint
npm run type-check
npm run test:app        # static guarantees + reliability/research unit tests
npm run build
```

The suites that need infrastructure run against disposable resources:

```bash
supabase test db        # pgTAP isolation + governance suites (Supabase CLI)
npm run test:security   # two-client Postgres/Realtime adversarial suites
npm run test:e2e        # Playwright journeys
```

`test:db` runs `supabase/tests/household_isolation.sql` and
`governance.sql` when the Supabase CLI is installed.
`test:security` runs when `SUPABASE_TEST_URL`, `SUPABASE_TEST_ANON_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY` point at a disposable project. Full E2E account
coverage additionally uses `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD`, and the
partner/outsider variables listed in `.env.example`. Without those variables
the infrastructure suites skip themselves, which is why CI keeps to the fast
lane instead of pretending those gates ran.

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

The legacy claim bridge is deliberately simple and unthrottled. Once every
v1 household has been claimed (or after a fixed migration window), close it:

```sql
revoke execute on function public.claim_legacy_household(text, text, text)
  from authenticated;
```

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
people involved. While the optional weekly check-in is still pending, the
pattern layer stays hidden entirely, so the pre-reveal awareness probe cannot
be contaminated by reading ahead.

An optional weekly check-in (`src/lib/reviewPulse.mjs`, two questions, 0–3)
lets a household track clarity and follow-through over time on their own
device — the repeated measure for "does this actually help". It is never
synced, never analysed, and exportable as text. There are deliberately no
push notifications: none exist to mute, and none add mental load.

An opt-in research mode (one panel per device, revocable at any time) assigns
the household to one of two review styles through the immutable
`enroll_household_study` backend assignment; nothing is randomised without an
explicit "Join the study" tap on that device.

## Evidence and validation

**Implemented:** Noticed can securely surface evidence-backed patterns in
recorded household noticing and resolution behaviour — concentration,
solo-carry, share-balance trends, quiet hand-offs, bounced recurring
responsibilities, and upcoming load. Every pattern is inspectable: the
review shows the per-person counts behind each claim.

**Measured:** an optional weekly check-in (two 0–3 self-reports plus a
deterministic awareness question answered *before* patterns are revealed)
records repeated measures on-device (`src/lib/reviewPulse.mjs`), sequenced
into a study timeline with missing weeks preserved as missing
(`src/lib/study.mjs`, `noticed-review-v4`).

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
