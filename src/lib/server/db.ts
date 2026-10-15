import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

export type Database = DatabaseSync;

/** Where the append-only migration files live by default. */
export function defaultMigrationsDirectory() {
  return path.join(process.cwd(), "backend", "migrations");
}

/**
 * Apply every migration that has not been applied yet, in filename order.
 *
 * Exported with an explicit directory so the upgrade path can be tested against
 * a REAL older database rather than a fresh one. Every existing schema test
 * opened `:memory:` and ran all migrations at once, which proves a new install
 * works and says nothing about the case that actually breaks in production:
 * a database that has been running for months, holding rows, being upgraded.
 * A migration can pass the first test and corrupt the second.
 */
export function applyMigrations(db: Database, directory = defaultMigrationsDirectory()) {
  db.exec(`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  ) STRICT`);
  const applied = new Set(
    (db.prepare("SELECT name FROM _migrations").all() as Array<{ name: string }>).map((row) => row.name),
  );
  for (const name of readdirSync(directory).filter((entry) => entry.endsWith(".sql")).sort()) {
    if (applied.has(name)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(readFileSync(path.join(directory, name), "utf8"));
      db.prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)").run(
        name,
        new Date().toISOString(),
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

export function openDatabase(
  databasePath: string,
  migrationsDirectory = defaultMigrationsDirectory(),
): Database {
  if (databasePath !== ":memory:") mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  applyMigrations(db, migrationsDirectory);
  return db;
}

export function transaction<T>(db: Database, action: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const globalDatabase = globalThis as typeof globalThis & { noticedDatabase?: Database };

export function getDatabase(): Database {
  if (!globalDatabase.noticedDatabase) {
    const databasePath = process.env.NOTICED_DATABASE_PATH || path.join(process.cwd(), "data", "noticed.db");
    globalDatabase.noticedDatabase = openDatabase(databasePath);
    globalDatabase.noticedDatabase
      .prepare("DELETE FROM sessions WHERE expires_at <= ?")
      .run(new Date().toISOString());
  }
  return globalDatabase.noticedDatabase;
}
