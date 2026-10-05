-- Add one product signal: responsibility_carried.
--
-- Fires when a member says a standing responsibility is on them. Recorded
-- because "does anybody actually use the responsibility control" is a fair
-- product question, and it is deliberately recorded WITHOUT a per-person
-- breakdown: counting who carries which responsibility, or how often, is a
-- fairness meter — the exact thing this feature exists to make unnecessary.
--
-- Additive, so the closed name set widens by exactly one value, following the
-- rebuild pattern migrations 006 and 008 established. A table CHECK cannot be
-- edited in place in SQLite, and applied migrations are append-only.
--
-- Note the tension this product holds throughout, stated once so the next
-- reader does not "fix" it: the feature exists to make an uneven load
-- visible, and the product will deliberately not measure the unevenness. The
-- signal answers "is the control used", never "who uses it more".
CREATE TABLE IF NOT EXISTS product_signals_v4 (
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
    'responsibility_carried',
    'weekly_review_opened',
    'weekly_review_completed',
    'weekly_check_in_answered'
  )),
  member_seat INTEGER CHECK (member_seat IS NULL OR member_seat IN (0, 1)),
  week_key TEXT,
  created_at TEXT NOT NULL
) STRICT;

INSERT OR IGNORE INTO product_signals_v4 (id, household_id, name, member_seat, week_key, created_at)
  SELECT id, household_id, name, member_seat, week_key, created_at
  FROM product_signals;

DROP TABLE product_signals;
ALTER TABLE product_signals_v4 RENAME TO product_signals;

CREATE INDEX IF NOT EXISTS product_signals_household_idx
  ON product_signals(household_id, created_at);
CREATE INDEX IF NOT EXISTS product_signals_created_idx
  ON product_signals(created_at);

-- Weekly idempotency, rebuilt for the renamed table. `responsibility_carried` is
-- a per-action event like `capture_resolved`, so it is deliberately NOT in this
-- list: a household may take on as many responsibilities as they like in a
-- week, and a retried request must not inflate anything.
CREATE UNIQUE INDEX IF NOT EXISTS product_signals_weekly_unique_idx
  ON product_signals(household_id, member_seat, name, week_key)
  WHERE name IN ('weekly_review_opened', 'weekly_review_completed', 'weekly_check_in_answered');
