/**
 * The product-measurement model: every KPI as a function with a precise
 * definition, a stated denominator, and an explicit note wherever the current
 * privacy model cannot answer the question honestly.
 *
 * Read this file as the reference. Each metric's doc comment IS the
 * definition; if the implementation and this text ever disagree, one of them
 * is a bug.
 *
 * PRIVACY MODEL (see src/lib/server/signals.ts):
 *   - rows are pseudonymous and content-minimised: household_id, an event
 *     name from a closed set, an optional member seat (0 or 1 within that
 *     household only), an optional week key, and a timestamp
 *   - no capture text, no names, no emails, no free-form metadata ever enter
 *     the signal table
 *   - what the signal table alone CANNOT answer is listed at the bottom of
 *     this file and must not be approximated from timing or session patterns
 */

import type { Database } from "./db";

export type MetricName =
  | "onboarding_completion"
  | "partner_join_conversion"
  | "household_activation"
  | "first_capture_rate"
  | "first_partner_capture_rate"
  | "both_member_activation"
  | "d7_retention"
  | "d14_retention"
  | "d28_retention"
  | "weekly_review_engagement"
  | "weekly_review_completion"
  | "attribution_adoption"
  | "repeat_capture_usage";

type Ratio = {
  metric: MetricName;
  numerator: number;
  denominator: number;
  /** null when the denominator is zero: a ratio of 0/0 is not 0. */
  rate: number | null;
};

function ratio(metric: MetricName, numerator: number, denominator: number): Ratio {
  return {
    metric,
    numerator,
    denominator,
    rate: denominator > 0 ? numerator / denominator : null,
  };
}

const HOUSEHOLD_BORN = `
  (SELECT MIN(created_at) FROM product_signals s2
   WHERE s2.household_id = s.household_id AND s2.name = 'household_created')`;

function countHouseholds(db: Database, where: string): number {
  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT s.household_id) AS n FROM product_signals s WHERE ${where}`,
    )
    .get() as { n: number } | undefined;
  return row?.n ?? 0;
}

/** Event-level count, for metrics defined per event rather than per household. */
function countEvents(db: Database, name: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM product_signals WHERE name = ?")
    .get(name) as { n: number } | undefined;
  return row?.n ?? 0;
}

/**
 * Onboarding completion — of households created, how many captured anything.
 *
 * Denominator: households with a `household_created` signal.
 * Numerator: those with a `first_capture` signal.
 *
 * A household whose owner abandoned the board before capturing anything is
 * uncounted in the numerator. That is the definition: "finished onboarding"
 * means the household reached the product's core action, not merely that the
 * create call succeeded.
 */
export function onboardingCompletion(db: Database): Ratio {
  return ratio(
    "onboarding_completion",
    countHouseholds(db, "s.name = 'first_capture'"),
    countHouseholds(db, "s.name = 'household_created'"),
  );
}

/**
 * Partner-join conversion — of households created, how many got a second
 * member.
 *
 * Denominator: households created.
 * Numerator: households with a `partner_joined` signal.
 *
 * Households still waiting on their partner count against this rate. That is
 * deliberate: "did the partner join?" is the product's most important
 * structural question.
 */
export function partnerJoinConversion(db: Database): Ratio {
  return ratio(
    "partner_join_conversion",
    countHouseholds(db, "s.name = 'partner_joined'"),
    countHouseholds(db, "s.name = 'household_created'"),
  );
}

/**
 * Household activation — of households created, how many both captured
 * something AND got a partner.
 *
 * Denominator: households created.
 * Numerator: households with both `first_capture` and `partner_joined`.
 *
 * The product is for two people; a household that only ever had one person
 * capturing is not "using Noticed", it is a personal notes list. This metric
 * says so, and `both_member_activation` below says which member actually
 * acted.
 */
export function householdActivation(db: Database): Ratio {
  return ratio(
    "household_activation",
    countHouseholds(db, "s.name = 'first_capture' AND EXISTS (SELECT 1 FROM product_signals s3 WHERE s3.household_id = s.household_id AND s3.name = 'partner_joined')"),
    countHouseholds(db, "s.name = 'household_created'"),
  );
}

/**
 * First-capture rate — of households created, how many captured within the
 * first 24 hours.
 *
 * Denominator: households created.
 * Numerator: households whose `first_capture` arrived within one day of
 * `household_created`.
 *
 * Activation speed, not lifetime capture: a household that captures on day
 * three did not finish onboarding promptly but is not excluded from other
 * metrics.
 */
export function firstCaptureRate(db: Database): Ratio {
  return ratio(
    "first_capture_rate",
    countHouseholds(
      db,
      // julianday() on both sides, not a text comparison: the stored ISO
      // timestamp ("T") sorts after SQLite's datetime() output (" "), which
      // dropped every capture on the next calendar day even inside 24 hours.
      `s.name = 'first_capture' AND EXISTS (
         SELECT 1 FROM product_signals s3
         WHERE s3.household_id = s.household_id AND s3.name = 'first_capture'
           AND julianday(s3.created_at) <= julianday(${HOUSEHOLD_BORN}, '+1 day'))`,
    ),
    countHouseholds(db, "s.name = 'household_created'"),
  );
}

/**
 * First-partner-capture rate — of households whose partner joined, how many
 * saw the partner capture something.
 *
 * Denominator: households with `partner_joined` (not all households: asking
 * "did the partner capture?" of households with no partner is nonsense).
 * Numerator: those where a capture event carries member_seat 1 — the partner's
 * own capture, proven by the seat the server derived, not inferred.
 */
export function firstPartnerCaptureRate(db: Database): Ratio {
  return ratio(
    "first_partner_capture_rate",
    countHouseholds(
      db,
      "s.name = 'partner_joined' AND EXISTS (SELECT 1 FROM product_signals s3 WHERE s3.household_id = s.household_id AND s3.member_seat = 1 AND s3.name IN ('first_capture', 'capture_created'))",
    ),
    countHouseholds(db, "s.name = 'partner_joined'"),
  );
}

/**
 * Both-member activation — of households whose partner joined, how many saw
 * BOTH members capture something.
 *
 * Denominator: households with `partner_joined`.
 * Numerator: those with a capture from seat 0 and a capture from seat 1.
 *
 * This is the "is anyone using this alone?" question, answered from the
 * server-derived member seat — never from timing heuristics. A household
 * where one person does everything fails this metric by construction.
 */
export function bothMemberActivation(db: Database): Ratio {
  return ratio(
    "both_member_activation",
    countHouseholds(
      db,
      `s.name = 'partner_joined' AND EXISTS (
         SELECT 1 FROM product_signals s3
         WHERE s3.household_id = s.household_id AND s3.member_seat = 0
           AND s3.name IN ('first_capture', 'capture_created'))
       AND EXISTS (
         SELECT 1 FROM product_signals s4
         WHERE s4.household_id = s.household_id AND s4.member_seat = 1
           AND s4.name IN ('first_capture', 'capture_created'))`,
    ),
    countHouseholds(db, "s.name = 'partner_joined'"),
  );
}

/**
 * D7 / D14 / D28 retention — of households old enough to be judged, how many
 * recorded any product signal at least N days after creation.
 *
 * Denominator: households created at least N+1 days before now. Households
 * too young to judge are excluded, not counted as unretained.
 * Numerator: those with a signal in [N days, ∞) after `household_created`.
 *
 * "A signal" means the household did something real (captured, resolved,
 * attributed, or deliberately reviewed) — a signal row is only ever created
 * by an action, never by a visit, so a household that merely opened the board
 * and changed nothing counts as inactive.
 */
export function d7Retention(db: Database, now = new Date()): Ratio {
  return withCutoff(db, now, 7, "d7_retention");
}
export function d14Retention(db: Database, now = new Date()): Ratio {
  return withCutoff(db, now, 14, "d14_retention");
}
export function d28Retention(db: Database, now = new Date()): Ratio {
  return withCutoff(db, now, 28, "d28_retention");
}

function withCutoff(db: Database, now: Date, days: number, metric: MetricName): Ratio {
  // julianday() on both sides for the same reason as firstCaptureRate: a text
  // comparison against datetime() put same-date timestamps on the wrong side
  // of the boundary, making households eligible early and early signals count.
  const eligible = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT household_id) AS n FROM product_signals
         WHERE name = 'household_created' AND julianday(created_at, '+${days + 1} day') <= julianday(?)`,
      )
      .get(now.toISOString()) as { n: number } | undefined
  )?.n ?? 0;
  const retained = (
    db
      .prepare(
        `SELECT COUNT(DISTINCT household_id) AS n FROM product_signals
         WHERE name = 'household_created'
           AND julianday(created_at, '+${days + 1} day') <= julianday(?)
           AND EXISTS (
             SELECT 1 FROM product_signals s3
             WHERE s3.household_id = product_signals.household_id
               AND julianday(s3.created_at) >= julianday(product_signals.created_at, '+${days} day'))`,
      )
      .get(now.toISOString()) as { n: number } | undefined
  )?.n ?? 0;
  return ratio(metric, retained, eligible);
}

/**
 * Weekly review engagement — of member-weeks in households that captured that
 * week, how many saw a deliberate review open.
 *
 * Denominator: member-weeks where that member captured in a household that
 * had at least one capture that week. Not "all member-weeks ever": a week with
 * nothing on the board has no review worth opening, and counting it would
 * punish the design.
 * Numerator: `weekly_review_opened` rows for those same member-weeks — joined
 * on (household, seat, week), the join migration 006 describes. Counting every
 * open instead let a member who opened the review in a week they did not
 * capture add to the numerator without adding to the denominator, so the
 * "proportion" could exceed 1: a household where one person captures and the
 * other opens the review scored 2.0.
 *
 * Counted per member seat, so two people opening the review in one household
 * is two engaged member-weeks — which is what "did both people engage?" needs.
 */
export function weeklyReviewEngagement(db: Database): Ratio {
  return ratio(
    "weekly_review_engagement",
    Number(
      ((
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM product_signals r
             WHERE r.name = 'weekly_review_opened' AND r.member_seat IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM product_signals capture
                 WHERE capture.household_id = r.household_id
                   AND capture.member_seat = r.member_seat
                   AND capture.week_key = r.week_key
                   AND capture.name IN ('first_capture', 'capture_created')
               )`,
          )
          .get() as { n: number } | undefined
      )?.n ?? 0),
    ),
    Number(
      ((
        db
          .prepare(
            `SELECT COUNT(DISTINCT capture.household_id || ':' || capture.member_seat || ':' || capture.week_key) AS n
             FROM product_signals capture
             WHERE capture.name IN ('first_capture', 'capture_created')
               AND capture.member_seat IS NOT NULL`,
          )
          .get() as { n: number } | undefined
      )?.n ?? 0),
    ),
  );
}

/**
 * Weekly review completion — of reviews deliberately opened, how many were
 * taken to their end.
 *
 * Denominator: `weekly_review_opened` rows.
 * Numerator: `weekly_review_completed` rows.
 *
 * Both events are per-week idempotent, so a reopened review cannot inflate
 * either side. "Completed" means the person pressed the review's end control;
 * it never means the optional check-in, which is its own event.
 */
export function weeklyReviewCompletion(db: Database): Ratio {
  return ratio(
    "weekly_review_completion",
    countEvents(db, "weekly_review_completed"),
    countEvents(db, "weekly_review_opened"),
  );
}

/**
 * Attribution adoption — of resolved captures, how many were followed by an
 * explicit "who actually did it".
 *
 * Denominator: `capture_resolved` events.
 * Numerator: `attribution_used` events.
 *
 * The answer itself (me / partner / together / unsure) is deliberately not
 * recorded: adoption is the product question, not who the household named.
 * One person answering is counted per event, so a household that attributes
 * every item scores high and one that never opens the option scores zero.
 */
export function attributionAdoption(db: Database): Ratio {
  return ratio(
    "attribution_adoption",
    countEvents(db, "attribution_used"),
    countEvents(db, "capture_resolved"),
  );
}

/**
 * Repeat-capture usage — of households that captured, how many captured on
 * more than one distinct day.
 *
 * Denominator: households with a capture.
 * Numerator: those with captures on at least two distinct calendar days.
 *
 * This is "is capture habitual or a one-off?" — a day boundary, not a week,
 * because a household trying the product on one weekend is exactly the
 * behaviour worth distinguishing from real use. What days those were is never
 * queried beyond the boundary check.
 */
export function repeatCaptureUsage(db: Database): Ratio {
  return ratio(
    "repeat_capture_usage",
    Number(
      ((
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM (
               SELECT household_id
               FROM product_signals
               WHERE name IN ('first_capture', 'capture_created')
               GROUP BY household_id
               HAVING COUNT(DISTINCT substr(created_at, 1, 10)) >= 2
             )`,
          )
          .get() as { n: number } | undefined
      )?.n ?? 0),
    ),
    countHouseholds(db, "s.name IN ('first_capture', 'capture_created')"),
  );
}

/**
 * Every metric in one call. This is the operator's view; there is no
 * dashboard and no export format beyond these rows.
 */
export function productMetrics(db: Database, now = new Date()): Ratio[] {
  return [
    onboardingCompletion(db),
    partnerJoinConversion(db),
    householdActivation(db),
    firstCaptureRate(db),
    firstPartnerCaptureRate(db),
    bothMemberActivation(db),
    d7Retention(db, now),
    d14Retention(db, now),
    d28Retention(db, now),
    weeklyReviewEngagement(db),
    weeklyReviewCompletion(db),
    attributionAdoption(db),
    repeatCaptureUsage(db),
  ];
}

/**
 * WHAT THE SIGNAL TABLE CANNOT ANSWER — stated here rather than approximated:
 *
 * 1. WHO the partner is. Seats are 0/1 within one household and are never
 *    joined to account ids. Questions about a specific person must be asked
 *    of the household's own data (items, membership), which the insight layer
 *    does with AGENTS.md's wording rules.
 *
 * 2. What the check-in ANSWERED. Only that it was submitted is recorded; the
 *    answers stay on the device that entered them.
 *
 * 3. What any capture SAID. No signal carries text; topic and rhythm
 *    questions live entirely in the household's own record.
 *
 * 4. Whether a partner READ the board without acting. Visits are invisible
 *    by design: a signal row exists only where a person did something. "Did
 *    my partner see this?" is unanswerable and must not be inferred.
 *
 * 5. Whether two SEATS are two PEOPLE. Two members sharing one account would
 *    look identical to one active person. The product's own identity rules
 *    (stable user ids) protect same-name members in the household record, but
 *    the signal table cannot distinguish a shared account from one person.
 *
 * 6. Exact ACTIVE minutes or attention. Nothing is measured client-side
 *    beyond deliberate button presses; there are no pageviews, no focus
 *    timers, and no session replay.
 *
 * 7. How the carrying load SPLITS between the two partners. The `item_carried`
 *    event records that someone took an item on and which seat they were — it
 *    is deliberately not a per-person tally, because counting who carries more
 *    would turn the voluntary "I have got this" button into a fairness meter
 *    and could be exported as one. The household's own rows show every carry
 *    that was declared, so the split is available to the two people who
 *    declared it; it is simply never counted here.
 */
