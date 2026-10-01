-- Household deletion must leave a trace after the household row (and every
-- household-scoped row that cascades from it) is gone. This table is
-- intentionally scoped to a user rather than a household and stores a
-- household reference without a foreign key, so the record survives.
CREATE TABLE IF NOT EXISTS household_deletion_events (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL,
  household_name TEXT,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL CHECK (reason IN ('deleted', 'owner_left')),
  item_count INTEGER NOT NULL DEFAULT 0 CHECK (item_count >= 0),
  member_count INTEGER NOT NULL DEFAULT 0 CHECK (member_count >= 0),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS deletion_events_actor_idx
  ON household_deletion_events(actor_user_id, created_at DESC);
