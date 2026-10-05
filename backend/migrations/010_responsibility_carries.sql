-- Carrying a RESPONSIBILITY rather than a single capture.
--
-- Carrying today lives on `items.carried_by_user_id`, which is the right shape
-- for "I have got this specific thing". But the premise of this product is
-- that the load is invisible because nobody ever agreed who holds it — and
-- most of what a household carries is not a task but a standing thing:
-- groceries, school letters, bins, the car. Those come back every week, and a
-- per-item flag cannot represent "groceries are on me". Every new "buy milk"
-- row started life unheld again, so the household could never see continuity
-- even when they had agreed it.
--
-- This adds that continuity WITHOUT adding an assignment:
--
--   responsibility_carries
--     household_id    which household
--     label           the rhythm engine's own representative label, e.g. "Groceries"
--     carried_by_user_id  who says they have it — SELF DECLARED, ALWAYS THE CALLER
--
-- The design constraints that keep this a Noticed feature and not a rota:
--
--   * NO TARGET PARAMETER. The caller names themselves. Nothing anywhere in
--     the codebase writes this column on another member's behalf. A control
--     that can put a name on someone else's responsibility is a chore chart,
--     and this table deliberately has no such operation.
--   * KEYED BY THE SHARED ENGINE. `label` is `representativeLabel()` from
--     rhythm.mjs, and lookups go through `sameResponsibility()`. "Is this the
--     same responsibility?" is therefore answered by exactly one function in
--     the codebase, and cannot drift from what the digest and forecast call a
--     rhythm.
--   * CONTINUITY, NOT HISTORY. Re-noticing groceries creates a new item; the
--     carry survives on the responsibility, so the household sees that this is
--     the fourth week in a row somebody has had it. That is what makes "did
--     that change actually last?" answerable at all.
--
-- Deliberately NOT stored here: due dates, recurrence rules, priority, a
-- schedule, or anything that would make a row read as a job. This records one
-- thing: a person said "this responsibility is on me".
CREATE TABLE IF NOT EXISTS responsibility_carries (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  carried_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  carried_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (household_id, label)
) STRICT;

-- The only query shape is "this household's carries", and the label is matched
-- through sameResponsibility rather than by equality, so the index is on the
-- household and the surviving scan is over a handful of rows.
CREATE INDEX IF NOT EXISTS responsibility_carries_household_idx
  ON responsibility_carries(household_id);

-- Case-insensitive so a re-noticed responsibility that the engine happens to
-- label slightly differently collapses onto one row instead of forking the
-- carry into two half-truths.
CREATE UNIQUE INDEX IF NOT EXISTS responsibility_carries_label_ci_idx
  ON responsibility_carries(household_id, label COLLATE NOCASE);
