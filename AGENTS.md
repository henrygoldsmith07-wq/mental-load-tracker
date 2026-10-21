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
| `retracted_at` | when its capturer WITHDREW it — the row stays, every panel ignores it |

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

## The rule that governs responsibility carries

`carried_by_user_id` above answers "am I holding this thing". It cannot answer
"do I have groceries", because groceries are not a thing — they are a standing
responsibility that arrives as a new row every week, each one with nobody on
it. So a household that had genuinely agreed "the bins are mine" looked, in
this product, exactly like a household that had agreed nothing.

`responsibility_carries` is that missing continuity. It carries the same
self-declared, reversible, no-target guarantee, for the same reasons:

- `setResponsibilityCarried(db, userId, householdId, label, carrying)` is the
  only writer. Its arity is asserted in
  `tests/backend.integration.test.ts`, so adding a target parameter fails the
  suite rather than quietly turning this into a rota.
- The label is the rhythm engine's `representativeLabel`, and lookups go
  through `sameResponsibility`. Comparing strings directly would split one
  responsibility into two and make an agreement look like it had lapsed.
- One person cannot take a responsibility off somebody else, and cannot
  re-assert one that is already theirs — they can only add their own.
- **Never a per-person count.** The product will deliberately not measure the
  unevenness it exists to make visible. `responsibility_carried` is a bare
  signal, for the same reason `item_carried` is.

### A responsibility carry covers the rows underneath it

This is the part that is easy to get wrong, and getting it wrong quietly
undoes the whole table.

A carry lives on the **standing thing**. Each occurrence is a separate item
row with nobody on it. So a household that has genuinely said "the bins are
mine" still had an open, unheld, unclaimed bin row underneath — and the feed
said "nobody has said they have it" while the panel directly above said
otherwise. One arrangement, two contradictory answers, one screen.

Three surfaces must agree, and they agree because they read one resolution:

- `openLooseEnds(items, now, carries)` resolves an item's carrier from a
  direct `carried_by_user_id` **first**, then from a matching claimed
  responsibility. Everything downstream — `unresolvedLoad`,
  `buildWhatIsStillOpen`, `buildRedistributionPrompt`, `buildNextWeekChange`
  — inherits it, so the fix belongs there and nowhere else.
- `withResponsibilityCarries` annotates feed rows with a read-only
  `responsibility_carried_by`. It **never** writes into
  `carried_by_user_id`; those answer different questions, and "who has this
  capture" is not "who has the bins".
- `describeCarry` reports `standing: true`, and the wording says so. A row
  covered by a standing claim reads *"part of something you have got"*, **not**
  *"you are carrying this"* — the first is true, the second would assert that
  somebody claimed this specific capture, which nobody did.

A covered row also offers **no carry toggle**. That toggle writes the row
carry, a different fact from the standing claim, so letting someone flip it
while the label talks about the recurring job is worse than offering nothing.
Direct row carries still win and still show the ordinary control.

`carries` defaults to `[]` everywhere, so no call site breaks and the load
engine has no opinion until a surface can supply carries.

### The household roster decides how many people there are

`detectDrift` refuses to speak unless it is handed two members, and that gate
is deliberate: "most of this noticing landed on one of you" is an accusation
when there is nobody to be imbalanced towards.

The trap is **where that count comes from.** Deriving it from the item record —
scanning `created_by` and `resolved_by_user_id` — reads a partner who has
joined and not yet captured anything as **absent**, so a two-person household
looks like a household of one and drift never fires. That silences the
product's headline insight for exactly the households it was written for: the
ones where one person does all the noticing. The quieter partner's silence
*is* the evidence, and a record-derived count reads that silence as absence.

So:

- **The count comes from the membership table**, via `useHouseholdMembers`
  (`src/lib/members.ts`, `GET /households/:id/members`). Authoritative about
  who exists.
- **The item record only supplies names.** `membersFromItems` is still the
  right source for a *spelling* — `noticed_by` is what a person wrote for
  themselves — and `resolveMembers` merges the two. It must never decide the
  count, and must never invent a second person.
- **A genuinely solo household still stays silent.** The roster widens the gate
  to the truth, not to everyone.

`tests/responsibilities.test.mjs` locks this in with a fixture in which one
partner never appears in the record at all.

## The rule that governs drift observations

`src/lib/responsibilities.mjs` names one shape: a standing responsibility that
keeps coming back, whose noticing consistently lands on one person, and that
nobody has ever said is on them.

All three must hold, and each condition is doing real work:

- **A household with two people.** Passed in as an argument, never inferred
  from the noticing. A person living alone is not imbalanced, and there must
  be no path by which one reaches this by accident.
- **One-sided noticing across at least three distinct weeks.** One week is
  noise. Two could be a bad week. Below this bar the product says nothing,
  because a false pattern here reads as an accusation.
- **Nobody has said they have it.** A standing agreement settles it, however
  lopsided the noticing, because that is a decision the household already made.

Deliberately not in the output: any comparison of who does more overall, any
sentence about whose problem it is, and any advice. The observation states what
is true about the record and stops there.
`tests/responsibilities.test.mjs` asserts the wording carries no verdict and no
instruction.

The distinction from item carrying: item carrying is about the **present
tense**, and clears when the item is marked done. A responsibility carry is
about a **recurring** thing, so it survives each occurrence and clears only
when somebody deliberately puts it down.

## The rule that governs claim tiers

`src/lib/longitudinal.mjs` splits everything it says into three tiers, and the
tier is structural rather than a matter of careful wording:

| Tier | What it is | Example |
| --- | --- | --- |
| `measure` | a count of stored rows | "8 captures recorded" |
| `observe` | a comparison **plus its method** | "share of the last 3 weeks vs the 3 before" |
| `offer` | a possibility, always a question | "that may reflect… does it match?" |

An `offer` carries `because`, the id of the observation under it, and cannot be
constructed without one. The method string on an observation is printed in the
UI, not hidden — a comparison you cannot check is indistinguishable from an
opinion. Any new longitudinal claim follows the same shape.

Two arithmetic rules that are easy to get wrong, and wrong in a dishonest
direction:

- **Pool counts across a window; never average weekly shares.** A week holding
  one capture scores a perfect 1.0 for whoever wrote it, so averaging weekly
  shares lets the quietest week swing the result as hard as the busiest — an
  evenly-noticing household gets reported as concentrated by arithmetic alone.
- **Key person tallies on `userId`, never on the display name.** Two same-named
  partners are two people.

`sharePhrase` exists because a percentage is a score. "Most of them" is
checkable against memory; "71%" is a number nobody in the household has ever
seen.

## The rule that governs the closing question

The weekly review ends with "What should we change next week?"
(`buildNextWeekChange`). It is the only step that asks for a decision, and
without it the review is a report card — which is what a couple stops opening.

- **It asks; it never assigns.** No candidate has a person on it. Every one is
  something a household could take on *themselves*, which is the only action
  this product offers and also the only honest one: nobody can be made to agree
  they do the bins.
- **Every candidate carries its `because`** — the measured fact that produced
  it. A list of things with no reasons would read as instructions, which is the
  one voice this product does not have.
- **Putting something DOWN is a candidate too.** Without it, "take on more" is
  the only move the app ever offers, which quietly rewards whoever is behind.
  You may only release a carry you asserted yourself.
- **Silence is a valid ending.** A clear record returns no candidates and says
  so. A weekly ritual that always finds something to complain about is one
  people stop doing. The question is still printed on a quiet week, so the step
  never becomes conditional on there being a complaint.

## The rule that governs review progress

Whether this week's review has been opened and finished lives in
`src/lib/reviewProgress.mjs`, keyed on **local Sunday** and scoped per
household **and** per person.

It exists because the review is a ritual, and the ritual's state used to be one
`useState`: a reload mid-review dropped you back at the entry button with your
place lost, and a week you had already worked through looked identical to one
you had never started. A ritual that forgets you finished it is one you stop
doing — which made "Done with this week" decorative.

- **Local-only, never synced.** This is about this device's experience of the
  review, not a fact about the household. No answer, decision or capture text
  is stored — only a week key and two timestamps.
- **Derived, not stored, expiry.** Nothing runs at the week boundary: the week
  key changes, so last week's "finished" simply stops matching. Do not add a
  timer or an effect to clear it.
- **One partner finishing must not finish it for the other.** The storage key
  carries the user id for exactly this reason; there is a test for it.
- **Re-opening a finished week clears the finish**, or "Open it again" is a
  button that visibly does nothing.
- **A corrupt record degrades to "not started", never to a crash**, and a
  hostile storage leaves the review fully usable — just forgetful.
- The record is pruned to a year, because it is "where was I", not history.
  The long-run record that matters is the pulse.

## The rule that governs the data export

`GET /api/households/:id/export?format=json|csv`. For a product whose pitch is
"this is the record of our life together", not being able to leave with your own
data is a real gap.

- It is a **file download, not an API response** — deliberately not wrapped in
  `okay()`, because a `{ data: … }` envelope around a CSV is a corrupt file.
- **Membership is checked before any row is read**, and a non-member gets the
  same denial as everywhere else rather than an empty file that would confirm
  the household id exists.
- **No credentials, ever.** No email, no `password_hash`, no `token_hash`, no
  sessions. The users table is not joined at all. Assert on the whole file body,
  not on keys, so a future `SELECT *` fails the test instead of shipping an
  address.
- **Retracted captures are included**, with `retracted_at` intact. Dropping them
  would make the export disagree with the audit trail — the same rewriting of
  history retraction exists to prevent.
- The **filename carries a hash of the household id, not the id**. The id is in
  the body for anyone already entitled to it; a filename travels into
  screenshots and downloads folders.
- The CSV writer neutralises leading `=`, `+`, `-` and `@` with an apostrophe:
  a capture is free text, and a spreadsheet would otherwise execute it.

## The rule that governs retraction

`retracted_at` exists because every other word for "this capture was wrong"
was a claim: marking done asserts the work happened, reopening asserts it is
still outstanding. Without it, a typo permanently contaminated every derived
surface, because each one treats every row as true.

- **Retract, never delete.** The row is retained and filtered out of every
  derived surface. Deleting it would erase the fact that someone had been
  asked about it, rewriting history underneath the partner who read it.
- **Self-only, and open-only.** You may withdraw what *you* captured, never
  your partner's, and never something already marked done — a closed item is
  the review's memory of work that happened. Both rules are enforced
  server-side; a hidden control is presentation, not a guarantee.
- **No target parameter**, for the same structural reason as carrying. If you
  need to retract on someone's behalf, you have left the product.
- **Reversible by the same person.** Mistaking a correction for a verdict must
  not itself require a correction.
- **No product signal.** How often a household retracts is a fact about its
  honesty habits, not a measure of the product. A rate here would invite
  optimising the wrong thing.

Filter retracted rows at the single point where confirmed rows are derived
(`Board.tsx`), not in each consumer — that is what stops a withdrawn capture
colouring one panel but not another.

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
- `src/lib/members.ts` — who BELONGS to the household, from the membership
  table. The authority on how many people there are; the item record is only
  ever a source of names. See the roster rule above.
- `src/components/WaitingForPartner.tsx` — the activation nudge. Almost every
  comparative insight needs a second person, so a solo household used to get a
  fraction of the product with nothing saying why, and the only invite control
  was inside the bottom settings disclosure. Shown above the capture box until
  a second member exists or the person declines; gated on the **roster**, never
  on the item record. `tests/activation-nudge.test.mjs` holds its shape.
- `src/lib/loadState.mjs` — the unresolved-load engine. Counts the whole open
  pile, not just this week, orders it oldest-first, and splits it by whether
  anyone has declared themselves on it. `buildRedistributionPrompt` lives here
  too, and returns null unless a fair swap is genuinely possible.
- **Never drop a row for being slightly in the future.** `created_at` is stamped
  at capture and a screen's clock is read at render, so the two differ by a few
  hundred milliseconds as a matter of course. Treating that as clock skew
  silently emptied the entire load panel — "Nothing is open right now." about a
  thing captured seconds earlier. Only refuse a row past
  `CLOCK_SKEW_TOLERANCE_MS`, which is real skew.
- A screen that computes many things about the same history takes **one
  clock**, so two steps cannot disagree across a week or month boundary — but
  it must be current, never frozen at mount, for the reason above.
  `src/lib/ClockProvider.tsx` owns that clock and `useClock()` reads it. It is
  a **context**, not a plain hook, on purpose: four panels each calling a
  `useClock()` hook get four clocks. Read it from the context and every panel
  on the screen gets the same `Date` object.
  The clock must genuinely advance. It used to be `useMemo(() => new Date(),
  [])`, documented as "a new Date per render" — it was not, because `useMemo`
  with an empty dependency list never invalidates, so the value was frozen at
  mount for the life of the screen. The visible cost was that a capture made
  more than five minutes after opening the board was treated as future-dated
  and dropped from the load panel. `tests/e2e/screen-clock.spec.ts` holds the
  current behaviour: it puts the browser's clock behind the server's, so a
  capture looks exactly as it does to a frozen clock, and requires it to be
  counted.
- No surface may read the clock for itself. `new Date()` inside a component is
  a second clock, and the board and the review are on the same screen — the
  feed's "Today" and the review's "this week" have to agree. `relativeTime`
  and `openAgePhrase` take the screen's clock for the same reason.
- `src/lib/recapture.mjs` — one-tap re-capture of a known rhythm. Reads the
  shared engine; invents no wording of its own, and withholds a chip for any
  responsibility already open on the board so it cannot manufacture duplicates.
- `src/lib/memory.ts` also owns `splitCapturedEntries`, the one rule for
  reading a pasted list as several things. Capture and the recall ritual both
  call it; neither may re-spell the separators.
- Week boundaries have exactly one definition: `weekKeyOf` in `rhythm.mjs`.
  `date.ts` and `server/signals.ts` import it rather than recomputing it. A
  second implementation is how a member-week splits in two inside the metrics.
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
