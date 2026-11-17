# Handover prompt — Noticed (`mental-load-tracker`)

You are taking over **Noticed**, a two-person household "invisible labour" product. You are already inside the repository as a coding agent. Work autonomously: investigate, decide, implement, verify, merge. Do not ask for the repo URL or a description of the project — discover it.

**Repository:** `C:\Users\rober\OneDrive\Documents\deepseek-harness\default-workspace\mental-load-tracker`
**Remote:** `github.com/henrygoldsmith07-wq/mental-load-tracker` — `main` is protected, PR required, no bypass.

---

## 1. What the product is

Noticed helps two people notice, remember and discuss household work that would otherwise stay invisible. **The board is an inbox; the weekly review is the product.**

It captures *observations* ("School form needs signing"), not tasks. It is explicitly **not** a shared to-do list, chore rota, fairness tracker, score, leaderboard, blame engine, or productivity dashboard. There is no AI model in the product, and that is a **deliberate architectural stance**, not a gap:

> Every claim in the product is deterministic, locally computed, and checkable against the record the household can see. `sharePhrase` exists because a percentage is a score — "most of them" is checkable against memory, "71%" is a number nobody in the household has ever seen.

**Do not add an LLM/chatbot/AI-summary feature.** It would convert verifiable claims into vibes and destroy the product's only moat. If you disagree, argue it in a PR description with evidence.

Read `AGENTS.md` **in full before writing any code** — it is the governing contract and it is unusually specific. `CLAUDE.md` just includes it. The rules there are load-bearing and are enforced by guard tests.

---

## 2. Current verified state

Baseline refreshed 17 Nov 2026: upstream `main` is at `eaae239`, with a long
series of local commits on `fix/stable-member-seats` pending review. A draft PR
**#28** ("Vyce Code (GLM 5.3 Flash) improvements") is still open upstream; its
`memberSeatFor` hunk is superseded by the merged seat fix. Check `git log` and
the PR list before acting — older sections of this document describe an
earlier session.

**Verification — last run on the local branch `fix/stable-member-seats`:**

| Check | Result |
|---|---|
| `npm run lint` | clean |
| `npm run type-check` | clean |
| `npm run test:app` | **311/311** |
| `npm run test:security` | **87/87** |
| `npm run build` | exit 0 |
| `npm run test:e2e -- --workers=1` | not run locally — Playwright browser binary unavailable |

**CI status needs checking before you rely on it.** Earlier notes recorded an
account billing block that failed `verify` in seconds; `README.md:59` explains
a separate, expected red **Vercel** status from an account-level integration
that declines this intentionally non-Vercel project. These are different
things — confirm the current state on GitHub rather than trusting either note.
All six local checks above are the authoritative verification available here.

---

## 3. The rules that govern the code

These come from `AGENTS.md` and are enforced by tests. **Fix code, never weaken a test.** Summary of the ones that bite most often:

- **The database records exactly three facts** about a thing's life: who *wrote it down* (`created_by`), who *marked it done* (`resolved_by`), and who *actually did it* (`resolution_scope`, only if the household said so). **"Marked done" is not "handled."** Safe wording: "captured by", "marked resolved by", "has someone on it". Unsafe: "X handled…", "X did most…", "X is responsible for…". A person-level comparison requires `attributionEvidence(...).canComparePeople` (≥3 attributed items each for 2 people).
- **Carrying** (`carried_by_user_id`) is the only forward-looking ownership fact. `setItemCarriedBy(db, userId, itemId, carrying)` is the **only** writer and takes no target, no assignee, no due date — deliberately no sibling operation can name a third person, so a rota cannot be bolted on later. **Never count carries per person**, never compare the two partners. Marking done clears the carry.
- **Responsibility carries** (`responsibility_carries`) cover the rows underneath a standing thing. `openLooseEnds(items, now, carries)` is the **single** resolution point; `withResponsibilityCarries` never writes into `carried_by_user_id`; a covered row offers **no carry toggle** and `describeCarry` reports `standing: true`.
- **The roster decides how many people there are** (`useHouseholdMembers` → membership table). The item record only supplies *names*. Deriving the count from items reads a quiet partner as absent and silences drift — the headline insight — for exactly the households it was written for.
- **Drift** (`src/lib/responsibilities.mjs`) requires: two people, one-sided noticing across **≥3 distinct weeks**, and nobody has claimed it. No verdict, no instruction, no advice.
- **Claim tiers** in `src/lib/longitudinal.mjs`: `measure` (a count), `observe` (a comparison **plus its method**, printed in the UI), `offer` (a possibility, always a question, carrying `because`). **Pool counts across a window; never average weekly shares.** Key person tallies on `userId`, never display name.
- **The closing question** ("What should we change next week?") asks; it never assigns. Every candidate carries its `because`. Putting something *down* is a candidate too. **Silence is a valid ending** — a clear record returns no candidates and says so, and the question is still printed.
- **Retraction** (`retracted_at`): retract, never delete. Self-only, open-only, reversible, no product signal. Filter retracted rows at the single point where confirmed rows are derived (`Board.tsx`), not in each consumer.
- **The export** is a file download (no `okay()` envelope), membership checked before any row is read, **no credentials ever** (assert on the whole file body), retracted captures included, filename carries a hash of the household id, CSV neutralises leading `=`/`+`/`-`/`@`.
- **One rhythm engine** (`src/lib/rhythm.mjs`). No surface may call `clusterByTopic` or define its own stop words. One week definition: `weekKeyOf`. One clock per screen: `useClock` (current, never frozen). **Never drop a row for being slightly in the future** — only past `CLOCK_SKEW_TOLERANCE_MS`.
- **Review progress** (`src/lib/reviewProgress.mjs`) is local-only, keyed on **local Sunday**, scoped per household **and** per person. One partner finishing must not finish it for the other. Re-opening a finished week clears the finish.
- **Password recovery is deliberately off** (`docs/operations.md`).

**Guard tests that will fail if you break these:** `tests/attribution-rhythm.test.mjs`, `tests/household-load.test.mjs`, `tests/responsibilities.test.mjs`, `tests/longitudinal.test.mjs`, `tests/resilience-ux.test.mjs`, `tests/text-similarity.test.mjs`, `tests/research-gating.test.mjs`, `tests/review-progress.test.mjs`, `tests/board-filter-resolved.test.mjs`, `tests/unpicked.test.mjs`.

**`.mjs` modules carry hand-written `.d.mts` declaration files** so `node --test` and the TypeScript client share one implementation. If you add an export, add its type. `src/lib/server/items.ts` imports `../attribution.mjs` **relatively** — the `@/` alias is not resolved by vitest.

---

## 4. Highest-value work, in priority order

### 1. Fix the CI billing block *(non-code, highest value)*
Every GitHub Actions `verify` run fails in 2–3 s at the account level. Until fixed, no change has been independently verified. Check Settings → Billing. Leave Vercel disconnected.

### 2. Audit the three commits that landed with no peer review
`0c3b6be` (household controls + reading prefs), `7f36b23` (poll backoff), `fda9df9` (unpicked insight). I found real bugs in two of them (`0c3b6be`'s collapse hid just-finished rows and broke 4 e2e tests; `fda9df9`'s `unpicked.mjs` filtered `item.retracted`, a field that does not exist on `Item` — it is `retracted_at`). **Assume more are there.** Specifically:
   - `src/lib/boardFilter.mjs` + `src/components/BoardFilter.tsx` — new, no `.d.mts`. Verify the filter/search ↔ collapse interaction holds for every filter.
   - `src/lib/pendingWrites.mjs` + the `nextBackoffMs` self-scheduling poll in `src/lib/items.ts` — verify the jitter floor cannot cause an instant re-poll loop and `visibilitychange` cannot double-fire.
   - `src/lib/displayPrefs.ts` — writes prefs to `localStorage` on every `prefs` change. I verified the hydration write is gated on `ready` so it re-writes the value it *read* (no cross-tab clobber), but check the class-toggling on `<html>` against `globals.css` and `le-studio.css`.
   - Audit `src/lib/unpicked.mjs` (my own #16) the same way — I fixed the `retracted` field, but does it apply the same contract as `openLooseEnds`?

### 3. Mobile / responsive layout — **partly done; measure before you build**
**There is not a single responsive breakpoint in the product.** `grep "@media"` across `src/app/globals.css` and `src/app/le-studio.css` returns only two `prefers-reduced-motion` blocks — **no width queries at all**. The entire board is one `max-w-2xl` column (`src/components/Board.tsx:371`). Every panel stacks vertically at every width.

**Update (PR #19):** before adding breakpoints, measure. At 390 px and 1440 px there is **no horizontal overflow** — the single column is a deliberate reading measure, not a bug, and a two-column board would push the product toward the productivity dashboard the rules forbid. What was actually wrong was that the project's own 44 px touch-target standard had been applied **only** to the capture box: the resolve toggle was 32 px, the retraction control 16 px, six settings disclosures 20 px, and the reading-comfort checkboxes 20 px. All are now 44 px, with `tests/e2e/touch-targets.spec.ts` holding it. The breakpoints question is still open, but it is a *reading-comfort* question, not a *broken* question — check it against real widths before assuming either way.

### 4. Onboarding and time-to-first-value
The first-run path is: `/` → `AuthForm` (email + password) → `OnboardingForm` (name + color + create household) → `/board`. That is already lean, and the landing copy is honest about what the product is not (`src/app/page.tsx:137-143`).

The real gap: **a brand-new household cannot capture anything until it has registered, named itself, picked a color, and created a household** — and on a board with zero captures the review shows only a placeholder (`WeeklyReview.tsx:308-323`). The first *value* moment (a captured thing and a first weekly review) is several steps past an empty form. Consider whether the first capture can happen earlier, and whether the empty-state copy can be more useful. Verify any change against the real first-run flow, not just the component.

### 5. Accessibility coverage
`tests/e2e/security.spec.ts:45` asserts labels exist; **nothing exercises a screen reader through the carry toggle, the retraction control, or the seven review steps.** The Playwright accessibility snapshot in `test-results/` is a good starting point. Add keyboard-only coverage for the retract/carry flows. `tests/e2e/household-journey.spec.ts` is the model to follow.

### 6. Performance and reliability
`src/lib/items.ts` polls every 20 s with jittered backoff. Check what happens on a long-lived tab: unbounded list growth, unnecessary re-renders, and the cost of the 20 s poll on a metered mobile connection.

**Correction (after PR #20):** an earlier version of this handover said "`useClock` is used correctly (current, not frozen)". That was wrong — it was read off the function's own comment, not tested. `useMemo(() => new Date(), [])` never invalidates, so the clock was frozen at mount for the life of the screen, and a capture made more than five minutes after opening the board was treated as future-dated and dropped from the load panel. It is now a ticking context provider (`src/lib/ClockProvider.tsx`) with a guard in `tests/e2e/screen-clock.spec.ts`. **Do not take any claim in this document on trust — check it.**

---

## 5. How to work

```powershell
git switch -c <type>/<topic>
# ... implement, verify ...
git commit -F <file>          # PowerShell has no heredoc for git commit -F
git push -u origin <branch>
gh pr create --title "..." --body-file <file> --base main --head <branch>
# wait for verify + e2e + topic-pipeline green
gh pr merge <n> --squash
git checkout main && git pull --ff-only && git branch -d <branch>
```

**Verification contract — all six must pass before a push:**

```powershell
npm.cmd run lint -- --max-warnings 0
npm.cmd run type-check
npm.cmd run test:app
npm.cmd run test:security
npm.cmd run build
npm.cmd run test:e2e -- --workers=1
```

### Traps that have already cost real time — read this

1. **Never run `build` and `test:e2e` concurrently.** They fight over `.next`. The symptom is misleading: tests fail in **2–33 ms** each with the dev server never started, which looks exactly like a code regression. Diagnose by duration — a real assertion failure takes seconds. Run e2e alone, and delete `test-results/` first.
2. **Never edit `.ts`/`.tsx` with PowerShell `Get-Content`/`Set-Content`.** It round-trips UTF-8 through the ANSI code page and turns every em dash into `â€”`. Three files were corrupted this way and it shipped. Use the `edit` tool.
3. **Don't `git add -A` scratch files.** A `commit7.txt` and an `e2e13.txt` got committed accidentally and needed a follow-up cleanup commit. Stage explicit paths, and delete scratch files before staging.
4. **PowerShell has no heredoc.** `git commit -F -` with `<<'EOF'` is a parse error. Write the message to a file and use `git commit -F <file>`.
5. **`gh pr create` needs `--body-file`** for multi-line bodies; PowerShell splits `--body` on spaces.
6. **Use `npm.cmd`, not `npm`**, in PowerShell.
7. `src/lib/server/items.ts` imports `../attribution.mjs` relatively — the `@/` alias breaks under vitest.

---

## 6. What "good" looks like here

This codebase has a strong, consistent voice: **honest copy, no overclaiming, structural guarantees over conventions, and every comment explaining why a decision was made.** The comments are unusually valuable — e.g. `ItemsFeed.tsx` explains that a just-finished row must not vanish, and *why*. A change that makes the code work but loses that reasoning is a regression in this repo even if the tests pass.

**Prefer:**
- Fixing a wrong claim, a broken guarantee, or a dead control.
- Removing redundancy and clarifying an existing surface.
- Strengthening an invariant with a test that would fail if someone broke it.
- Small, coherent, well-explained changes that make the product more *honest* and more *usable*.

**Avoid:**
- AI/LLM features, scores, leaderboards, badges, due dates, assignments, or anything that reads as a productivity dashboard.
- Widening `canComparePeople` or loosening any attribution gate to make a claim appear.
- New dependencies, parallel abstractions, or large rewrites.
- Features added because a competitor has one.

**Note:** `git revert` must stay a legitimate rollback, so `backend/migrations/*.sql` is **append-only — never edit an applied file**.

---

## 7. Report honestly

Distinguish clearly between **implemented**, **verified**, and **unverified**. Do not claim a check passed unless you ran it and it passed. If something cannot run (missing credentials, billing block, Postgres not available), say so plainly. Report real numbers (tests passed, tests failed) — not adjectives.

**Start by reading `AGENTS.md` in full, then verify the six commands above run green on `main` before you change anything.** Then pick the highest-value item from §4 you can complete properly, implement it, and merge it.
