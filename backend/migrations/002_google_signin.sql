-- Google sign-in (Auth.js).
--
-- An account can now be reached two ways — email+password, or Google — but
-- there is still exactly one users row behind either, so every household
-- membership and item keeps its owner. Signing in with Google using the
-- address of an existing password account LINKS the two rather than creating
-- a second, empty account.
--
-- Strictly additive: ADD COLUMN only. Existing rows keep their password hash
-- and get NULL Google columns, which is precisely "no Google link yet".
--
-- Deliberately NOT a table rebuild. Dropping and recreating `users` is the
-- usual SQLite recipe for relaxing a NOT NULL, but it cannot be done safely
-- here: `PRAGMA foreign_keys` is ON and cannot be changed inside the
-- transaction the migration runner opens, so `DROP TABLE users` would fire
-- ON DELETE CASCADE and take every household, membership and item with it.
--
-- So `password_hash` stays NOT NULL, and a Google-only account stores the
-- unusable sentinel below instead. It is not a bcrypt hash, so it can never
-- match any password (bcrypt.compare returns false); `verifyPassword` also
-- rejects it explicitly rather than relying on that alone.

-- Google's stable subject claim. Preferred over email when matching, because
-- it survives the user changing the address on their Google account.
ALTER TABLE users ADD COLUMN google_sub TEXT;
ALTER TABLE users ADD COLUMN name TEXT;
ALTER TABLE users ADD COLUMN image TEXT;

-- One Google identity may back at most one account.
CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_idx ON users (google_sub);

-- The sessions table is no longer read or written: Auth.js keeps the session
-- in a signed JWT cookie instead of an opaque database token. It is left in
-- place so this migration stays reversible. Existing rows are inert —
-- everyone signs in again once after deploy.
