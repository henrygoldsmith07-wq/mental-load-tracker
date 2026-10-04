<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Noticed — agent notes

## What this product is, and what it must never become

Noticed helps two people notice, remember and discuss household work that
would otherwise stay invisible. The board is an inbox; the weekly review is
the product.

It must not become a shared to-do list, a chore rota, a fairness tracker, a
score, a leaderboard, a blame engine or a productivity dashboard. Every
feature request should be checked against that list before it is written.
Do not add a feature merely because a competitor has one.

## The rule that governs all the insight copy

The database records exactly three facts about a thing's life — two about
finishing it, and one about who has it right now:

| Column | Means |
| --- | --- |
| `noticed_by` / `created_by` | who WROTE IT DOWN |
| `resolved_by` | who MARKED IT DONE |
| `resolution_scope` | who ACTUALLY DID IT — only if the household said so |
| `carried_by_user_id` | who says they HAVE IT RIGHT NOW — self-declared, only |

"Marked done" is **not** "handled". One person very often marks a thing done
that the other actually did.

So the wording rules are:

- Safe: "captured by", "noticed by", "marked resolved by", "appeared
  repeatedly", "may reflect anticipating", "looks like keeping track",
  "has someone on it", "nobody has said they are on it", "open for N weeks".
- Unsafe unless the data proves it: "X handled…", "X carries…", "X did
  most…", "X is responsible for…".
- A claim about who is DOING work requires
  `attributionEvidence(...).canComparePeople` — at least three attributed
  items for each of two people. Households that never use the field simply
  never get those claims, and nothing else changes.

`tests/attribution-rhythm.test.mjs` enforces most of this. If you add a new
insight, add the same kind of assertion.

## The rule that governs carrying

`carried_by_user_id` is the only forward-looking ownership fact in the
product. It exists so the review can tell "nobody has taken this on" apart
from "someone already has it" — the distinction that makes a fair handover
possible at all.

It is NOT an assignment, and the guarantee is structural rather than a
convention:

- `setItemCarriedBy(db, userId, itemId, carrying)` is the only writer in the
  codebase and takes no target, no assignee and no due date. There is
  deliberately no sibling operation that can name somebody else, so a rota
  cannot be bolted on later. Keep it that way: if you ever need to name a
  third person, you have left the product.
- Marking an item done clears the carry. Carrying is present tense; a closed
  item has no present, and a carried-but-done row would read as "this person
  is still doing it".
- Never count carries per person and never phrase a comparison between the
  two partners. Report coverage — "3 of 8 open things have someone on them".
  The split is already visible on each row, self-declared; the product does
  not rank it for them.
- Never prompt a redistribution when nobody has ever carried anything. There
  is nobody to redistribute to, and asking a solo household to hand work to
  nobody is the failure mode, not a nicety.

`tests/household-load.test.mjs` and the carrying cases in
`tests/backend.integration.test.ts` enforce this. Any new surface that reads
this column needs the same kind of assertion.

## Architecture

- `src/lib/rhythm.mjs` — the single rhythm engine. Weekly digest, invisible-
  work memory, quiet forecast and monthly patterns all derive recurrence from
  it. **No surface may call `clusterByTopic` or define its own stop words**;
  that is how two panels end up contradicting each other. There is a test
  that checks exactly this.
- `src/lib/attribution.mjs` — who did the work, and, mostly, when we do not
  know. No I/O, no React.
- `src/lib/carrying.mjs` — who has a thing right now. Deliberately the
  smallest vocabulary in the product: one optional fact, one boolean.
- `src/lib/loadState.mjs` — the unresolved-load engine. Counts the whole open
  pile, not just this week, orders it oldest-first, and splits it by whether
  anyone has declared themselves on it. `buildRedistributionPrompt` lives here
  too, and returns null unless a fair swap is genuinely possible.
- `src/lib/recapture.mjs` — one-tap re-capture of a known rhythm. Reads the
  shared engine; invents no wording of its own.
- `src/lib/server/` — the service layer, split by domain (`auth`,
  `households`, `invitations`, `items`, `audit`, `auditLog`, `study`,
  `membership`, `validation`, `recovery`). `noticed.ts` is a barrel so old
  imports keep working.
- `src/lib/server/membership.ts` is the single home for authorization.
  `requireMember` and `requireOwner` — do not hand-roll membership checks.
- `backend/migrations/*.sql` — applied transactionally on startup, tracked in
  `_migrations`. **Append only; never edit an applied file.**

`.mjs` modules carry hand-written `.d.mts` declaration files so the
`node --test` suites and the TypeScript client share one implementation. If
you add an export, add its type.

Note: `src/lib/server/items.ts` imports `../attribution.mjs` **relatively**.
The `@/` alias is not resolved by vitest.

## Verification

```bash
npm run lint
npm run type-check
npm run test:app
npm run test:security
npm run build
npm run test:e2e
```

All six must pass before a push. Fix the code; do not weaken the check.

`npm run test:e2e` starts a dev server and waits for it. On a slow
filesystem that takes minutes — the timeout in `playwright.config.ts` is
deliberately generous for that reason.

## Testing style

Prefer invariant-based deterministic tests over anything timing- or
randomness-sensitive. Build fixtures from **local** date components, not UTC
strings: week boundaries are local, so a UTC fixture shifts by a day on a
machine ahead of UTC and the test passes locally while failing in CI.

There is a `decoy hash` in `auth.ts` compared when an email is unknown, to
equalise login timing. Do not remove it without a replacement.

## Deployment

Read `docs/operations.md` first. The short version: one persistent volume,
exactly one app process, backups that are actually verified with
`npm run backup:verify`, and additive-only migrations so `git revert` stays
a legitimate rollback.

Password recovery is deliberately **off** — see the end of that document.
