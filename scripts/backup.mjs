import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function fail(message) {
  console.error(`Backup failed: ${message}`);
  process.exitCode = 1;
}

const source = path.resolve(
  process.env.NOTICED_DATABASE_PATH || path.join(process.cwd(), "data", "noticed.db"),
);

if (!existsSync(source)) {
  fail(`database does not exist at ${source}`);
} else {
  const backupDir = path.resolve(
    process.env.NOTICED_BACKUP_DIR || path.join(path.dirname(source), "backups"),
  );
  mkdirSync(backupDir, { recursive: true });

  const stamp = new Date().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const target = path.join(backupDir, `noticed-${stamp}.db`);

  if (existsSync(target)) {
    fail(`refusing to overwrite existing backup ${target}`);
  } else {
    let db;
    try {
      db = new DatabaseSync(source);
      db.exec("PRAGMA busy_timeout = 5000");
      db.exec(`VACUUM INTO ${sqlString(target)}`);
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    } finally {
      db?.close();
    }

    if (process.exitCode !== 1) {
      let checkDb;
      try {
        checkDb = new DatabaseSync(target);
        const rows = checkDb.prepare("PRAGMA quick_check").all();
        const healthy = rows.length === 1 && Object.values(rows[0] ?? {})[0] === "ok";
        if (!healthy) {
          fail("SQLite quick_check did not return ok");
        } else {
          console.log(`Backup verified: ${target}`);
        }
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error));
      } finally {
        checkDb?.close();
      }
    }
  }
}
