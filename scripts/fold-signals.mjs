/**
 * Fold and prune product signals: the retention policy's single step.
 *
 * Raw signal rows are useful for about a quarter — long enough for D28
 * retention and a run of weeks. Older rows are folded into
 * `product_signal_monthlies` (month, name, seat, count — no household
 * identifier) and deleted, so long-run trends survive household deletion
 * precisely because the aggregates cannot be joined to one. See
 * `src/lib/server/signals.ts` and the "Telemetry retention" section of
 * docs/operations.md.
 *
 * Idempotent and order-independent: safe to run hourly, daily, or ten times
 * in a row. An empty database is not an error.
 *
 * Usage:
 *   node scripts/fold-signals.mjs
 *   npm run signals:fold
 *
 * Wire this into the same cron that runs `npm run backup` — the two are
 * both periodic database housekeeping.
 */

import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.env.NOTICED_DATABASE_PATH ??= path.join(root, "data", "noticed.db");

const { getDatabase } = await import(
  pathToFileURL(path.join(root, "src", "lib", "server", "db.ts")).href
);
const { foldAndPruneSignals, signalMonthlies } = await import(
  pathToFileURL(path.join(root, "src", "lib", "server", "signals.ts")).href
);

const db = getDatabase();

let result;
try {
  // Strict mode: a locked database or a missing rollup table must fail the
  // scheduled job, not print the same "0 folded" as a healthy no-op.
  result = foldAndPruneSignals(db, new Date(), { throwOnError: true });
} catch (error) {
  console.error(
    `Product signal fold FAILED: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}

if (result) {
  console.log(
    `Product signals folded: ${result.folded} row(s) older than the retention window moved to monthly counts and pruned.`,
  );

  const monthlies = signalMonthlies(db);
  if (monthlies.length > 0) {
    const total = monthlies.reduce((sum, row) => sum + row.events, 0);
    console.log(`Monthly rollup now holds ${total} event count(s) across ${monthlies.length} bucket(s).`);
  } else {
    console.log("Monthly rollup is empty: nothing has aged past the retention window yet.");
  }
}
