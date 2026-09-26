CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS password_reset_user_idx
  ON password_reset_tokens(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS password_reset_expiry_idx
  ON password_reset_tokens(expires_at);

CREATE TABLE IF NOT EXISTS study_consents (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consented_at TEXT NOT NULL,
  withdrawn_at TEXT,
  PRIMARY KEY (household_id, user_id)
) STRICT;
CREATE INDEX IF NOT EXISTS study_consents_household_idx
  ON study_consents(household_id, withdrawn_at);
