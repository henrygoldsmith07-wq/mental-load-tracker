-- Measurement integrity for product signals.
--
-- Migration 005's header called these rows "anonymous". They are not: each row
-- keys on household_id, which joins to the households table, so the honest
-- description is PSEUDONYMOUS and content-minimised. That correction is the
-- reason this migration also reshapes the table — the old shape could not
-- answer the product's most important measurement question without guessing.
--
-- What changes and why:
--
-- 1. member_seat (0 or 1) — which of the household's two seats acted. Derived
--    server-side from position in household_memberships (the creator is seat
--    0, the partner seat 1). It carries no name, no email, no account id and
--    is meaningless outside its household, so it is not a general tracking
--    identifier. It exists so "did both people actually use it?" can be
--    answered with evidence instead of inferred from timing. Stored only on
--    events where a member acted; never accepted from the client.
--
-- 2. week_key — the Sunday-starting week the row belongs to, set server-side
--    on every row. Weekly events use it for idempotency; the product metrics
--    join captures to review opens on (household, seat, week), which needs
--    captures to carry it too. The partial unique index below applies to
--    WEEKLY EVENT NAMES ONLY, so a household may capture as often as it likes
--    in one week while re-opening the review or retrying a lost request
--    cannot inflate engagement.
--
-- 3. The name set is corrected to what the product actually does:
--    weekly_review_completed no longer piggybacks on the optional check-in
--    (that is its own event, weekly_check_in_answered), and forecast_viewed
--    is dropped: it never fired, and "viewed" is mount semantics, not
--    behaviour. Rows under dropped names are not carried over.
--
-- 4. product_signal_monthlies — month-scoped COUNTS with no household_id and
--    no member identifier. Aggregates here survive household and account
--    deletion precisely because they cannot be joined to anything; they carry
--    long-run trends while raw rows age out (see retention in
--    src/lib/server/signals.ts: raw rows are folded and pruned after 90 days).
CREATE TABLE IF NOT EXISTS product_signals_v2 (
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
    'weekly_check_in_answered'
  )),
  member_seat INTEGER CHECK (member_seat IS NULL OR member_seat IN (0, 1)),
  week_key TEXT,
  created_at TEXT NOT NULL
) STRICT;

INSERT INTO product_signals_v2 (id, household_id, name, member_seat, week_key, created_at)
  SELECT id, household_id, name, NULL, NULL, created_at
  FROM product_signals
  WHERE name IN (
    'household_created', 'partner_invited', 'partner_joined', 'first_capture',
    'capture_created', 'capture_resolved', 'attribution_used',
    'weekly_review_opened', 'weekly_review_completed'
  );

DROP TABLE product_signals;
ALTER TABLE product_signals_v2 RENAME TO product_signals;

CREATE INDEX IF NOT EXISTS product_signals_household_idx
  ON product_signals(household_id, created_at);
CREATE INDEX IF NOT EXISTS product_signals_created_idx
  ON product_signals(created_at);

-- Idempotency for weekly events: one row per household, seat, name, week.
-- Weekly names only — captures may repeat freely within a week.
CREATE UNIQUE INDEX IF NOT EXISTS product_signals_weekly_unique_idx
  ON product_signals(household_id, member_seat, name, week_key)
  WHERE name IN ('weekly_review_opened', 'weekly_review_completed', 'weekly_check_in_answered');

-- Month-scoped rollups: counts only. Deliberately no household_id and no
-- member identifier, so a surviving aggregate can never be attributed back to
-- a household that deleted its data.
CREATE TABLE IF NOT EXISTS product_signal_monthlies (
  month TEXT NOT NULL,
  name TEXT NOT NULL,
  member_seat INTEGER CHECK (member_seat IS NULL OR member_seat IN (0, 1)),
  events INTEGER NOT NULL,
  PRIMARY KEY (month, name, member_seat)
) STRICT;
