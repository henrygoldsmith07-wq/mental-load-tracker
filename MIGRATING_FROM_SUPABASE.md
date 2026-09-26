# Migrating from Supabase

The application no longer imports `@supabase/supabase-js` or needs Supabase environment variables. New installations can start with an empty SQLite database.

For an existing production project:

1. Keep Supabase running and put the old app into read-only mode.
2. Export `auth.users`, `households`, `household_memberships`, `household_invitations`, `items`, and `study_household_assignments` separately.
3. Do not export active invitation tokens: Supabase stores only their hashes and they should be recreated after cut-over.
4. Import users first, then households, memberships, items, and study assignments while retaining UUIDs.
5. Supabase password hashes are not part of normal application exports. Create local accounts through a password-reset/re-enrolment flow; never weaken authentication to carry passwords across.
6. Start Noticed with `NOTICED_DATABASE_PATH` pointing to the imported database.
7. Verify two-account household sharing, cross-household denial, item resolution, and database backup/restore.
8. Deploy the new frontend/backend together, then retire Supabase only after a rollback window.
9. After the legacy-code migration window closes, set `NOTICED_ENABLE_LEGACY_CLAIM=0` so the bridge is no longer exposed.

The target schema is [backend/migrations/001_initial.sql](./backend/migrations/001_initial.sql). A production importer must be written against the exact exported columns and user-reset plan; guessing that mapping risks orphaning memberships or assigning data to the wrong account.
