import { existsSync, readdirSync } from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDirectory = nodePath.join(root, "backend", "migrations");

/**
 * Prove that a backup file is actually restorable, rather than merely present.
 *
 * A backup that has never been restored is a hypothesis. This opens the file,
 * checks its integrity, and confirms that the tables and rows the product
 * depends on are actually inside it — which is what actually breaks in
 * practice (an empty or truncated file still passes a naive existence check).
 *
 * Usage:
 *   node scripts/verify-backup.mjs [path-to-backup.db]
 *   npm run backup:verify
 *
 * Exit code 0 means restorable. Anything else is an alert.
 */

function fail(message) {
  console.error(`Backup verification failed: ${message}`);
  process.exitCode = 1;
}

/**
 * Tables the running product reads on every request. A backup missing any of
 * these is not a backup of Noticed, even if the file opens cleanly.
 *
 * Names match the CURRENT schema (migration 001 onward). An earlier version of
 * this list asked for `invitations` and `audit_events` — names from a
 * pre-Supabase schema — so the verifier failed on every healthy backup while
 * the operations docs claimed backups were verified. That is exactly the kind
 * of claim this script exists to keep honest.
 */
const REQUIRED_TABLES = [
  "users",
  "households",
  "household_memberships",
  "household_invitations",
  "items",
  "responsibility_carries",
  "sessions",
  "household_audit_events",
  "product_signals",
];

const path = process.argv[2] ?? process.env.NOTICED_BACKUP_PATH;

if (!path) {
  fail("no backup path given (pass one as an argument or set NOTICED_BACKUP_PATH)");
} else if (!existsSync(path)) {
  fail(`no file at ${path}`);
} else {
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
  } catch (error) {
    fail(`cannot open ${path}: ${error instanceof Error ? error.message : String(error)}`);
    db = undefined;
  }

  if (db) {
    try {
      const integrity = db.prepare("PRAGMA integrity_check").all();
      const verdict = Object.values(integrity[0] ?? {})[0];
      if (verdict !== "ok") {
        fail(`integrity_check returned "${verdict}"`);
      }

      const present = new Set(
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((row) => String(row.name)),
      );
      const missing = REQUIRED_TABLES.filter((table) => !present.has(table));
      if (missing.length > 0) {
        fail(`missing tables: ${missing.join(", ")}`);
      }

      // Column-level check: a backup taken before a migration must be readable
      // by the code that will restore it. This catches the case where the file
      // is intact but predates a schema change the server expects.
      const itemColumns = new Set(
        db.prepare("PRAGMA table_info(items)").all().map((row) => String(row.name)),
      );
      for (const column of [
        "id",
        "text",
        "resolved",
        "resolution_scope",
        // Migration 007. Without these the restored server would reject every
        // carry write as an unknown column, so the failure moves from restore
        // time to the first tap.
        "carried_by_user_id",
        "carried_at",
        // Migration 009. Same reasoning as 007: a restored server missing
        // these rejects every retraction as an unknown column, so the failure
        // would surface on the first "That wasn't right" tap rather than here.
        "retracted_at",
        "retracted_by_user_id",
      ]) {
        if (!itemColumns.has(column)) {
          fail(`items is missing column "${column}" — this backup predates that migration`);
        }
      }

      // Table-level check for migration 010. The same reasoning as the columns
      // above: a restored server missing this table answers every responsibility
      // carry with "no such table", so a household would silently lose every
      // standing agreement they had made. Losing it is invisible — nobody looks
      // for an absent thing they never knew was recorded.
      const carryTables = new Set(
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all()
          .map((row) => String(row.name)),
      );
      if (!carryTables.has("responsibility_carries")) {
        fail("missing table: responsibility_carries — this backup predates migration 010");
      }

      // Migration completeness: every migration the running code ships must
      // already be recorded in the backup. The table and column checks above
      // catch a backup missing a schema change they name, but a migration can
      // also widen a CHECK constraint without adding a table or column —
      // migration 012 added `household_renamed` and `account_password_changed`
      // to the audit action set. A backup from before it passed every check
      // above and then failed the first rename or password change after
      // restore. An older backup failing here is the documented behaviour:
      // start the app so migrations catch it up, then verify a new backup.
      if (!present.has("_migrations")) {
        fail("missing table: _migrations — this backup predates the migration tracker");
      } else {
        const shipped = readdirSync(migrationsDirectory)
          .filter((entry) => entry.endsWith(".sql"))
          .sort();
        const applied = new Set(
          db.prepare("SELECT name FROM _migrations").all().map((row) => String(row.name)),
        );
        const pending = shipped.filter((name) => !applied.has(name));
        if (pending.length > 0) {
          fail(`missing migrations: ${pending.join(", ")} — this backup predates them`);
        }
      }

      if (process.exitCode !== 1) {
        const counts = {};
        for (const table of REQUIRED_TABLES) {
          counts[table] = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
        }
        console.log(`Restorable: ${path}`);
        console.table(counts);
      }
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    } finally {
      db.close();
    }
  }
}
