CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS households (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'Our household',
  legacy_code TEXT COLLATE NOCASE UNIQUE,
  legacy_claimed_at TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS household_memberships (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  display_name TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (household_id, user_id)
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS household_one_owner_idx
  ON household_memberships(household_id) WHERE role = 'owner';
CREATE INDEX IF NOT EXISTS memberships_user_idx ON household_memberships(user_id, created_at);

CREATE TABLE IF NOT EXISTS household_invitations (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  invited_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  accepted_at TEXT,
  accepted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS invitations_household_idx ON household_invitations(household_id, created_at DESC);

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  noticed_by TEXT NOT NULL,
  noticed_by_color TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  client_nonce TEXT,
  created_at TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
  resolved_by TEXT,
  resolved_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS items_household_idx ON items(household_id, created_at DESC);
CREATE INDEX IF NOT EXISTS items_creator_created_idx ON items(created_by, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS items_creator_nonce_idx
  ON items(created_by, client_nonce) WHERE client_nonce IS NOT NULL;

CREATE TABLE IF NOT EXISTS household_audit_events (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL CHECK (action IN (
    'invite_created', 'invite_accepted', 'invite_revoked', 'member_joined',
    'member_removed', 'role_changed', 'ownership_transferred',
    'household_created', 'household_deleted'
  )),
  target_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS audit_household_idx ON household_audit_events(household_id, created_at DESC);

CREATE TABLE IF NOT EXISTS study_household_assignments (
  household_study_id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL UNIQUE REFERENCES households(id) ON DELETE CASCADE,
  arm TEXT NOT NULL CHECK (arm IN ('insight', 'control')),
  assigned_at TEXT NOT NULL,
  study_version TEXT NOT NULL DEFAULT 'noticed-review-v4'
) STRICT;
