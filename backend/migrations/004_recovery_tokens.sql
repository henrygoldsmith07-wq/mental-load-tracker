-- Storage seam for password recovery. The product does NOT ship a recovery
-- flow: delivering a reset link needs an email transport this repository does
-- not have, and a screen that silently never sends would tell a household
-- their account is recoverable when it is not. See src/lib/server/recovery.ts --
-- every entry point refuses with recovery_unavailable until an operator
-- registers a real transport and sets NOTICED_RECOVERY_FROM.
--
-- The table exists so that wiring a transport later is a configuration change
-- rather than a schema migration against live household data.
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx
  ON password_reset_tokens(user_id, created_at DESC);

-- Only unredeemed tokens are ever looked up; this keeps that lookup narrow
-- and makes the expiry sweep cheap.
CREATE INDEX IF NOT EXISTS password_reset_tokens_live_idx
  ON password_reset_tokens(expires_at) WHERE consumed_at IS NULL;
