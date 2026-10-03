-- Product signals, deliberately anonymous.
--
-- The purpose is to answer whether Noticed works as a product: do households
-- come back, do both partners contribute, does anyone open the weekly review,
-- is the attribution field used at all. Those questions need COUNTS, not
-- content. This table therefore holds:
--
--   household_id  which household acted (needed for retention queries; the
--                 id is random and carries no personal information)
--   name          which product moment happened, from a fixed set
--   created_at    when
--
-- Nothing else. In particular there is deliberately NO user id, NO email, NO
-- capture text and NO free-text column of any kind, so a signal row cannot
-- become a side channel for household content. The CHECK constraint enforces
-- the fixed name set at the database level, so an accidental code path cannot
-- write arbitrary strings into it.
CREATE TABLE IF NOT EXISTS product_signals (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (name IN (
    'household_created',
    'partner_invited',
    'partner_joined',
    'first_capture',
    'capture_created',
    'capture_resolved',
    'attribution_used',
    'weekly_review_opened',
    'weekly_review_completed',
    'forecast_viewed'
  )),
  created_at TEXT NOT NULL
) STRICT;

-- Retention queries read one household's signals oldest-first, and the
-- hourly rollup scans by time.
CREATE INDEX IF NOT EXISTS product_signals_household_idx
  ON product_signals(household_id, created_at);
CREATE INDEX IF NOT EXISTS product_signals_created_idx
  ON product_signals(created_at);
