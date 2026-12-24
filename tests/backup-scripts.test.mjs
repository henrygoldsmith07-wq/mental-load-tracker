/**
 * The backup scripts are a data-integrity boundary but had no behavioural
 * test: the docs prescribe them as the way out of a single-disk deployment.
 * Exercise the real commands against a real migrated SQLite file, then prove a
 * corrupt backup is rejected.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, truncateSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function run(script, args, env) {
  return spawnSync(
    process.execPath,
    [path.join(root, "scripts", script), ...args],
    { encoding: "utf8", env: { ...process.env, ...env } },
  );
}

test("backup creates a restorable file and verify rejects a corrupt one", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "noticed-backup-test-"));
  const { openDatabase } = await import("../src/lib/server/db.ts");
  const dbPath = path.join(dir, "noticed.db");
  try {
    const db = openDatabase(dbPath);
    db.exec(
      `INSERT INTO users (id, email, password_hash, created_at)
       VALUES ('u1', 'backup@example.com', 'hash', '2026-01-01T00:00:00.000Z')`,
    );
    db.close();

    const backupDir = path.join(dir, "backups");
    const made = run("backup.mjs", [], {
      NOTICED_DATABASE_PATH: dbPath,
      NOTICED_BACKUP_DIR: backupDir,
    });
    assert.equal(made.status, 0, made.stderr);

    const files = readdirSync(backupDir).filter((name) => name.endsWith(".db"));
    assert.equal(files.length, 1);
    const backup = path.join(backupDir, files[0]);

    const verified = run("verify-backup.mjs", [backup], {});
    assert.equal(verified.status, 0, verified.stderr);

    // Truncating the file guarantees an unreadable database, so integrity_check
    // must reject it rather than passing a corrupted backup.
    const { size } = statSync(backup);
    truncateSync(backup, Math.floor(size / 2));
    const rejected = run("verify-backup.mjs", [backup], {});
    assert.equal(rejected.status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verify rejects a backup that predates a shipped migration", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "noticed-backup-migration-"));
  const { openDatabase } = await import("../src/lib/server/db.ts");
  try {
    // A database migrated only as far as the previous release: every table
    // and column the verifier checks exists, but the audit table's CHECK
    // constraint predates the latest migration, so the first rename or
    // password change after a restore would fail. Verification must refuse it
    // rather than call it restorable.
    const migrations = path.join(dir, "migrations");
    mkdirSync(migrations);
    const shipped = readdirSync(path.join(root, "backend", "migrations"))
      .filter((name) => name.endsWith(".sql"))
      .sort();
    const latest = shipped.at(-1);
    for (const name of shipped.filter((entry) => entry < latest)) {
      copyFileSync(path.join(root, "backend", "migrations", name), path.join(migrations, name));
    }
    const dbPath = path.join(dir, "old.db");
    const db = openDatabase(dbPath, migrations);
    db.close();

    const rejected = run("verify-backup.mjs", [dbPath], {});
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /missing migrations: /);
    assert.ok(rejected.stderr.includes(latest), `expected ${latest} in: ${rejected.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("verify refuses to run without a path", () => {
  const result = run("verify-backup.mjs", [], { NOTICED_BACKUP_PATH: "" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no backup path given/);
});
