import { randomUUID } from "node:crypto";
import type { Database } from "./db";

/**
 * Product signals, deliberately anonymous.
 *
 * These exist to answer whether Noticed works: do households come back, do
 * both partners contribute, is the weekly review used, is the attribution
 * field ignored. Those are COUNTS questions. Nothing here records capture
 * text, names, emails or any content — a signal row is three fields (which
 * household, which moment, when) and the database schema has no column that
 * could hold anything else.
 *
 * The name set is fixed (see migration 005's CHECK): a code path cannot write
 * a free-form string even by accident.
 */

export type ProductSignalName =
  | "household_created"
  | "partner_invited"
  | "partner_joined"
  | "first_capture"
  | "capture_created"
  | "capture_resolved"
  | "attribution_used"
  | "weekly_review_opened"
  | "weekly_review_completed"
  | "forecast_viewed";

const SIGNAL_NAMES = new Set<string>([
  "household_created",
  "partner_invited",
  "partner_joined",
  "first_capture",
  "capture_created",
  "capture_resolved",
  "attribution_used",
  "weekly_review_opened",
  "weekly_review_completed",
  "forecast_viewed",
]);

/**
 * Record one product moment for a household.
 *
 * Never throws: a signal is never worth failing a user's write over. An
 * unknown name is dropped rather than stored, so the CHECK constraint cannot
 * reject a write and take the user's action down with it.
 */
export function recordProductSignal(
  db: Database,
  householdId: string | null | undefined,
  name: ProductSignalName | string,
  now = new Date(),
) {
  if (!householdId || !SIGNAL_NAMES.has(name)) return;
  try {
    db.prepare(
      "INSERT INTO product_signals (id, household_id, name, created_at) VALUES (?, ?, ?, ?)",
    ).run(randomUUID(), householdId, name, now.toISOString());
  } catch {
    // Instrumentation must never break the product. A missing table (an
    // operator who skipped the migration) or a foreign-key miss on a deleted
    // household is not a reason to fail the write that triggered this.
  }
}

/**
 * Retention windows, answering "did households survive onboarding?".
 *
 * A household is "retained" at N weeks when it produced at least one signal
 * in the window [N weeks, N+1 weeks) after it was created. Both members need
 * not be active for retention — that is what `partnersContributing` measures
 * separately — so the two questions stay distinct.
 */
export function householdRetention(db: Database, weeks: 1 | 2 | 4) {
  const row = db
    .prepare(
      `WITH created AS (
         SELECT household_id, MIN(created_at) AS born
         FROM product_signals WHERE name = 'household_created'
         GROUP BY household_id
       )
       SELECT COUNT(DISTINCT s.household_id) AS retained
       FROM product_signals s JOIN created c ON c.household_id = s.household_id
       WHERE s.created_at >= datetime(c.born, ?)
         AND s.created_at < datetime(c.born, ?)`,
    )
    .get(`+${weeks * 7} days`, `+${(weeks + 1) * 7} days`) as { retained: number } | undefined;
  return row?.retained ?? 0;
}

/**
 * Households where more than one person captured or attributed — the
 * product's core question: is this actually shared?
 *
 * Counted from capture_created/attribution signals only; the signals carry no
 * user id, so "contributing" here means the household recorded activity from
 * more than one session pattern is not knowable — and deliberately so. The
 * honest version of this question lives in the household's own data (who
 * captured what), which the insight layer already answers with the wording
 * rules in AGENTS.md. This function counts households that CAME BACK and
 * recorded activity after the first day, which is measurable without identity.
 */
export function sustainedEngagement(db: Database) {
  const row = db
    .prepare(
      `WITH created AS (
         SELECT household_id, MIN(created_at) AS born
         FROM product_signals WHERE name = 'household_created'
         GROUP BY household_id
       )
       SELECT COUNT(DISTINCT s.household_id) AS engaged
       FROM product_signals s JOIN created c ON c.household_id = s.household_id
       WHERE s.created_at >= datetime(c.born, '+1 day')`,
    )
    .get() as { engaged: number } | undefined;
  return row?.engaged ?? 0;
}

/** How many households used each signal at all. One row per name. */
export function signalCounts(db: Database) {
  return db
    .prepare(
      "SELECT name, COUNT(*) AS count, COUNT(DISTINCT household_id) AS households FROM product_signals GROUP BY name ORDER BY name",
    )
    .all() as Array<{ name: string; count: number; households: number }>;
}
