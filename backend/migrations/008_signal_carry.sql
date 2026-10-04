-- Add one product signal: item_carried.
--
-- Fires when a member says they are taking an open item on. Recorded because
-- "does anybody actually use the carrying control" is a fair product question,
-- and it is deliberately recorded WITHOUT a per-person breakdown: counting who
-- carries what would be a fairness meter, which is exactly what this feature
-- exists to avoid.
--
-- Additive, so the closed name set is widened by exactly one value. The table
-- is rebuilt the same way migration 006 established the pattern, because that
-- migration's CHECK constraint cannot be edited in place — SQLite has no
-- ALTER for a table constraint, and applied migrations are append-only.
--
-- Migration 006 deliberately preserved `member_seat` on carry rows: it is a
-- seat inside one household, carries no identity, and the weekly partial
-- index below still does not apply to this name (a member may carry as many
-- items as they like in a week, and a retry must not inflate anything).
CREATE TABLE IF NOT EXISTS product_signals_v3 (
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
    'item_carried',
    'weekly_review_opened',
    'weekly_review_completed',
    'weekly_check_in_answered'
  )),
  member_seat INTEGER CHECK (member_seat IS NULL OR member_seat IN (0, 1)),
  week_key TEXT,
  created_at TEXT NOT NULL
) STRICT;

-- Carry the existing rows across. An INSERT OR IGNORE rather than a plain
-- INSERT so re-running this migration on a database that already has the new
-- table cannot abort on the primary key.
INSERT OR IGNORE INTO product_signals_v3 (id, household_id, name, member_seat, week_key, created_at)
  SELECT id, household_id, name, member_seat, week_key, created_at
  FROM product_signals;

DROP TABLE product_signals;
ALTER TABLE product_signals_v3 RENAME TO product_signals;

CREATE INDEX IF NOT EXISTS product_signals_household_idx
  ON product_signals(household_id, created_at);
CREATE INDEX IF NOT EXISTS product_signals_created_idx
  ON product_signals(created_at);

-- Weekly idempotency, rebuilt for the renamed table. The weekly event set is
-- unchanged: `item_carried` is a per-action event like `capture_resolved`, so
-- it is deliberately NOT in this list.
CREATE UNIQUE INDEX IF NOT EXISTS product_signals_weekly_unique_idx
  ON product_signals(household_id, member_seat, name, week_key)
  WHERE name IN ('weekly_review_opened', 'weekly_review_completed', 'weekly_check_in_answered');