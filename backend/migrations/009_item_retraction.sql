-- Retracting a capture that was wrong.
--
-- Every row in `items` is currently treated as true by every derived surface:
-- the rhythm engine groups them, the weekly review counts them, the
-- attribution evidence bar needs them. So a capture that should never have
-- existed — a typo ("bin rota" for "bins rota"), something captured on
-- autopilot that did not happen, a note one partner did not mean to publish —
-- stays on the board permanently and quietly colours the review.
--
-- There was no way to take it back. The only edits available both make a
-- CLAIM: marking done asserts the work happened, reopening asserts it is still
-- outstanding. Nothing could say "that did not happen".
--
-- This adds the missing verb:
--
--   retracted_at          when the person who captured it withdrew it
--   retracted_by_user_id   who withdrew it (always the original capturer)
--
-- Deliberate properties, all of them load-bearing:
--
--   * Retraction, not deletion. The row is kept and hidden from every derived
--     surface, so the history of what the household noticed is never rewritten
--     underneath the partner who read it. Deleting a row would erase the fact
--     that someone had been asked about it.
--   * Self-only. You can withdraw what YOU captured, never what your partner
--     captured. One person cannot quietly remove the other's observations, and
--     this is enforced server-side, not by hiding a control.
--   * Open-only. A closed item is the review's record of what happened; it is
--     not retractable. Withdrawing it would be a way to erase the fact that a
--     piece of work was ever marked done.
--   * Reversible by the same person. A retraction is a correction, not a
--     verdict, and mistaking one for the other must not itself need a correction.
--
-- ON DELETE SET NULL mirrors the other actor columns: if an account is ever
-- deleted the row survives and simply stops naming anyone.
ALTER TABLE items ADD COLUMN retracted_at TEXT;
ALTER TABLE items ADD COLUMN retracted_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

-- Every open/resolved query filters on this, so it is indexed like the rest.
CREATE INDEX IF NOT EXISTS items_retracted_idx
  ON items(household_id) WHERE retracted_at IS NOT NULL;