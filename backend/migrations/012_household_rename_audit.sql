-- The household finally has a name worth changing, and the password change the
-- backend already records finally has a legal value: this rebuilds the audit
-- table adding `household_renamed` and `account_password_changed`.
--
-- SQLite cannot extend a CHECK constraint in place, so this rebuilds the
-- table and carries every existing row across. Additive in effect: no row is
-- dropped, no column changes meaning, and older code that never writes the new
-- action reads the rebuilt table exactly as before.
CREATE TABLE household_audit_events_new (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN (
    'invite_created', 'invite_accepted', 'invite_revoked', 'member_joined',
    'member_removed', 'role_changed', 'ownership_transferred',
    'household_created', 'household_deleted', 'household_renamed',
    'account_password_changed'
  )),
  target_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
) STRICT;
INSERT INTO household_audit_events_new
  (id, household_id, actor_user_id, action, target_user_id, detail, created_at)
  SELECT id, household_id, actor_user_id, action, target_user_id, detail, created_at
  FROM household_audit_events;
DROP TABLE household_audit_events;
ALTER TABLE household_audit_events_new RENAME TO household_audit_events;
CREATE INDEX IF NOT EXISTS audit_household_idx ON household_audit_events(household_id, created_at DESC);
