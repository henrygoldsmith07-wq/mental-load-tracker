-- Carrying a thing right now, in the household's own words.
--
-- Noticed already stores two facts about finishing something (who NOTICED a
-- thing, and who MARKED IT DONE). Neither of them answers the question the
-- weekly review keeps circling: is this actually being taken on by anyone
-- right now, or is it just sitting there?
--
-- This adds that third fact, and nothing else:
--
--   carried_by_user_id   who has said THEY are carrying this, right now
--
-- Deliberate properties, all of them load-bearing:
--
--   * Self-declared only. A member can say they are carrying something; there
--     is no operation anywhere that writes this field on someone else's behalf.
--     There is therefore no assignment, no rota, no chivvying — the thing this
--     column could most easily have become is the thing it cannot become.
--   * Nullable, and NULL is the default. Households that never use it behave
--     exactly as they do today.
--   * Forward-looking, not retrospective. It says who is carrying something
--     now; the retrospective "who did it" answer stays in `resolution_scope`.
--     The two are never conflated, because they answer different questions.
--   * Cleared, never accumulated, when the item is marked done: carrying is a
--     statement about the present tense, and a closed item has no present.
--
-- ON DELETE SET NULL mirrors `resolved_by_user_id`: if a member ever leaves,
-- the surviving household keeps its record and simply stops naming them.
ALTER TABLE items ADD COLUMN carried_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE items ADD COLUMN carried_at TEXT;

-- Open items are looked up by carrier constantly (who am I holding right now,
-- and what is still unheld), so that lookup must not scan the whole history.
CREATE INDEX IF NOT EXISTS items_carried_idx
  ON items(household_id, carried_by_user_id) WHERE carried_by_user_id IS NOT NULL;