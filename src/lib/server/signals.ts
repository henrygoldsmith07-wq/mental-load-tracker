import { randomUUID } from "node:crypto";
import { weekKeyOf } from "../rhythm.mjs";
import type { Database } from "./db";
import { transaction } from "./db";

/**
 * Product signals: content-minimised, household-scoped, pseudonymous.
 *
 * Precise about what these rows are, because the earlier description was not:
 * every row keys on `household_id`, which joins to the households table, so
 * these rows are NOT anonymous. They are pseudonymous (an id, not a person)
 * and content-minimised (a fixed event name and a timestamp — never capture
 * text, names, emails or free-form metadata).
 *
 * EVENT SEMANTICS. Every name below means one human action, not a render:
 *
 *   household_created        a person completed creating a household
 *   partner_invited          the owner generated a fresh invitation link
 *   partner_joined           a second person accepted an invitation and became
 *                            a member (one per membership)
 *   first_capture            the first capture a household ever created
 *   capture_created          a capture was saved server-side (the first one is
 *                            recorded as first_capture only)
 *   capture_resolved         a capture was marked done
 *   attribution_used         the optional "who actually did it" was answered
 *   item_carried             a member said they are carrying an open item.
 *                            Recorded as a bare event — never as a per-person
 *                            count, which would make it a fairness meter.
 *   responsibility_carried    a member said a standing responsibility is on
 *                            them. Same rule, same reason: the product will
 *                            deliberately not measure the unevenness it exists
 *                            to make visible.
 *   weekly_review_opened     a person deliberately started the weekly review
 *                            from its entry point — NOT the review card
 *                            rendering because someone opened the board.
 *                            Idempotent per household, seat and week
 *   weekly_review_completed  a person reached the end of that review and
 *                            closed it deliberately — NOT a check-in answer.
 *                            Idempotent per household, seat and week
 *   weekly_check_in_answered the separate optional check-in was submitted.
 *                            Its own event: the review flow does not depend on
 *                            it and it must not stand in for "completed".
 *
 * WHAT THESE ROWS DELIBERATELY CANNOT ANSWER is documented in
 * `src/lib/server/productMetrics.ts` alongside every metric definition.
 *
 * The name set is closed at three levels: this module's set, the database
 * CHECK constraint (migration 006), and the client endpoint's allowlist. The
 * client may record ONLY events it can honestly observe (the weekly ones);
 * capture and membership events are written server-side inside the actions
 * themselves and are never accepted over HTTP.
 */

export type ProductSignalName =
  | "household_created"
  | "partner_invited"
  | "partner_joined"
  | "first_capture"
  | "capture_created"
  | "capture_resolved"
  | "attribution_used"
  | "item_carried"
  | "responsibility_carried"
  | "weekly_review_opened"
  | "weekly_review_completed"
  | "weekly_check_in_answered";

/**
 * The subset the client endpoint accepts. Everything else is server-side only:
 * a client cannot claim it captured something or that a partner joined.
 */
export const CLIENT_SIGNAL_NAMES: ReadonlySet<string> = new Set([
  "weekly_review_opened",
  "weekly_review_completed",
  "weekly_check_in_answered",
]);

const SIGNAL_NAMES = new Set<string>([
  "household_created",
  "partner_invited",
  "partner_joined",
  "first_capture",
  "capture_created",
  "capture_resolved",
  "attribution_used",
  "item_carried",
  "responsibility_carried",
  "weekly_review_opened",
  "weekly_review_completed",
  "weekly_check_in_answered",
]);

/** Raw signal rows older than this are folded into monthlies and pruned. */
export const SIGNAL_RETENTION_DAYS = 90;

/**
 * The Sunday-starting week key for a moment. Stored only on weekly events so
 * the uniqueness index can enforce one row per week.
 *
 * This used to be a private copy of the rhythm engine's `weekKeyOf`. That was
 * the dangerous kind of duplicate: it agreed today, but if the app's week
 * definition ever changed, these metrics — and the weekly uniqueness index
 * built on it — would have kept bucketing by the old rule while the rest of
 * the product moved, silently splitting one member-week into two. There is now
 * exactly one definition of "what week is this", and it is imported.
 */
export { weekKeyOf } from "../rhythm.mjs";

/**
 * Which of the household's two seats a user occupies: the creator is seat 0,
 * the partner is seat 1. Derived from the server's record and never accepted
 * from the client.
 *
 * The creator is identified by the `household_created` audit event's actor,
 * not by the current `role`. `created_at` alone has millisecond resolution, so
 * a couple setting up together can leave both memberships on one timestamp and
 * fall through to comparing two UUIDs — the partner then becomes seat 0 by
 * luck of the draw. Ordering by role instead fixes the tie but breaks the
 * other half: `transferOwnership` swaps roles, so every signal written after
 * the transfer would silently re-seat the pair and the engagement timeline
 * would change meaning halfway through. The audit event is written once in
 * the creation transaction and never mutated, so it is the stable tie-break.
 *
 * Households claimed from the v1 migration carry the same event (added to
 * `claimLegacyHousehold`); older rows without one fall back to membership
 * order, which is no worse than before.
 *
 * This is a pseudonymous member dimension scoped entirely to one household:
 * no name, no email, no account id is stored, and a seat number is
 * meaningless outside its household. Its one purpose is letting "did both
 * people use it?" be answered from evidence. A user who is not a member has
 * no seat and no signal is recorded.
 */
export function memberSeatFor(
  db: Database,
  householdId: string,
  userId: string | null | undefined,
): number | null {
  if (!userId) return null;
  try {
    const rows = db
      .prepare(
        `SELECT m.user_id
         FROM household_memberships m
         WHERE m.household_id = ?
         ORDER BY
           CASE WHEN m.user_id = (
             SELECT a.actor_user_id
             FROM household_audit_events a
             WHERE a.household_id = m.household_id AND a.action = 'household_created'
             ORDER BY a.created_at ASC
             LIMIT 1
           ) THEN 0 ELSE 1 END,
           m.created_at,
           m.user_id`,
      )
      .all(householdId) as Array<{ user_id: string }>;
    const index = rows.findIndex((row) => row.user_id === userId);
    return index === 0 || index === 1 ? index : null;
  } catch {
    return null;
  }
}

/**
 * Record one product moment.
 *
 * Never throws: instrumentation must never fail a user's action. An unknown
 * name is dropped rather than stored. For weekly events the unique index
 * (household, seat, name, week) makes repeat firing a no-op, so a remount, a
 * hydration pass or a retried request cannot inflate engagement — the row
 * either already exists for that week or it is written exactly once.
 */
export function recordProductSignal(
  db: Database,
  input: {
    householdId: string | null | undefined;
    name: ProductSignalName | string;
    userId?: string | null;
    now?: Date;
  },
) {
  const householdId = input.householdId;
  const name = input.name;
  if (!householdId || !SIGNAL_NAMES.has(name)) return;

  const now = input.now ?? new Date();
  const seat = memberSeatFor(db, householdId, input.userId);
  // Every event in this schema was caused by a household member. If the actor
  // is not one of the household's two seats, the row would be meaningless —
  // and a null seat would also escape the weekly uniqueness index, letting a
  // non-member spam fabricated engagement. Drop it.
  if (seat === null) return;
  const weekKey = weekKeyOf(now);

  try {
    db.prepare(
      `INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), householdId, name, seat, weekKey, now.toISOString());
  } catch {
    // Two acceptable outcomes share this branch: the weekly uniqueness index
    // rejecting a duplicate (the signal is already recorded — the correct
    // state), and an instrumentation failure on a missing table or a deleted
    // household. Neither may reach the user's action.
  }
}

/**
 * Retention: fold raw rows into month-scoped counts, then delete them.
 *
 * Raw events are useful for about a quarter — long enough to answer D28
 * retention and see a run of weeks. What must survive longer are trends, and
 * `product_signal_monthlies` holds exactly that: counts by month, name and
 * seat, with no household_id and no member identifier, so a surviving
 * aggregate cannot be attributed to a household that later deleted its data.
 *
 * Rows belonging to a household that still exists are kept within the
 * retention window; deleting a household cascades its raw rows away
 * regardless (the FK does that), and the rollups it already contributed to
 * stay for the reason above — they no longer name it.
 *
 * @returns {{folded: number, pruned: number}} for tests and operator logs
 */
export function foldAndPruneSignals(
  db: Database,
  now = new Date(),
  options: { throwOnError?: boolean } = {},
): { folded: number; pruned: number } {
  const cutoff = new Date(now.getTime() - SIGNAL_RETENTION_DAYS * 86_400_000).toISOString();
  try {
    const stale = db
      .prepare(
        "SELECT id, name, member_seat, created_at FROM product_signals WHERE created_at < ?",
      )
      .all(cutoff) as Array<{ id: string; name: string; member_seat: number | null; created_at: string }>;
    if (stale.length === 0) return { folded: 0, pruned: 0 };

    const fold = db.prepare(
      `INSERT INTO product_signal_monthlies (month, name, member_seat, events)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(month, name, member_seat) DO UPDATE SET events = events + 1`,
    );
    const prune = db.prepare("DELETE FROM product_signals WHERE id = ?");

    // Fold and prune must be one transaction: a failure between the two for
    // any row would leave it in both the raw and rollup tables, and the next
    // run would count it twice.
    return transaction(db, () => {
      let folded = 0;
      for (const row of stale) {
        fold.run(row.created_at.slice(0, 7), row.name, row.member_seat);
        prune.run(row.id);
        folded += 1;
      }
      return { folded, pruned: folded };
    });
  } catch (error) {
    // Server callers treat retention as opportunistic: a locked database just
    // means it runs next time. The CLI opts into a strict path, because a
    // cron job that prints "0 folded" for a failed run is indistinguishable
    // from a healthy one and hides unbounded data growth.
    if (options.throwOnError) throw error;
    return { folded: 0, pruned: 0 };
  }
}

/** Month-scoped rollups survive deletion; this is the operator's view of them. */
export function signalMonthlies(db: Database) {
  try {
    return db
      .prepare(
        "SELECT month, name, member_seat, events FROM product_signal_monthlies ORDER BY month, name, member_seat",
      )
      .all() as Array<{ month: string; name: string; member_seat: number | null; events: number }>;
  } catch {
    return [];
  }
}

/** How many households used each signal at all. One row per name. */
export function signalCounts(db: Database) {
  try {
    return db
      .prepare(
        "SELECT name, COUNT(*) AS count, COUNT(DISTINCT household_id) AS households FROM product_signals GROUP BY name ORDER BY name",
      )
      .all() as Array<{ name: string; count: number; households: number }>;
  } catch {
    return [];
  }
}
