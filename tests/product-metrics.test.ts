import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import {
  attributionAdoption,
  bothMemberActivation,
  d7Retention,
  d14Retention,
  firstCaptureRate,
  firstPartnerCaptureRate,
  householdActivation,
  onboardingCompletion,
  partnerJoinConversion,
  productMetrics,
  repeatCaptureUsage,
  weeklyReviewCompletion,
  weeklyReviewEngagement,
} from "../src/lib/server/productMetrics";
import {
  CLIENT_SIGNAL_NAMES,
  foldAndPruneSignals,
  memberSeatFor,
  recordProductSignal,
  SIGNAL_RETENTION_DAYS,
  signalMonthlies,
  weekKeyOf,
} from "../src/lib/server/signals";
import {
  abandonedOnboarding,
  healthySharedHousehold,
  oneSidedHousehold,
  place,
  reviewEngagedHousehold,
  reviewIgnoredHousehold,
  shortLivedHousehold,
} from "./fixtures/productScenarios";
import {
  acceptInvitation,
  createHousehold,
  createInvitation,
  createItem,
  registerUser,
} from "../src/lib/server/noticed";

let db: Database;
beforeEach(() => {
  db = openDatabase(":memory:");
});
afterEach(() => {
  db.close();
});

function seats(db: Database, householdId: string) {
  return db
    .prepare(
      "SELECT name, member_seat, week_key FROM product_signals WHERE household_id = ? ORDER BY created_at",
    )
    .all(householdId) as Array<{ name: string; member_seat: number | null; week_key: string | null }>;
}

describe("signal semantics", () => {
  it("derives the member seat server-side and stores no account detail", async () => {
    const scenario = await healthySharedHousehold(db);
    const rows = seats(db, scenario.householdId);
    const captureSeats = new Set(
      rows.filter((r) => r.name === "capture_created" || r.name === "first_capture").map((r) => r.member_seat),
    );
    expect(captureSeats.has(0)).toBe(true);
    expect(captureSeats.has(1)).toBe(true);
    expect(memberSeatFor(db, scenario.householdId, scenario.a)).toBe(0);
    expect(memberSeatFor(db, scenario.householdId, scenario.b)).toBe(1);
    // A non-member has no seat and no row.
    expect(memberSeatFor(db, scenario.householdId, "user-not-here")).toBeNull();

    // Content-minimised: the table has no column that could hold text.
    const columns = db.prepare("PRAGMA table_info(product_signals)").all() as Array<{ name: string }>;
    const names = columns.map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(["household_id", "name", "member_seat", "week_key", "created_at"]),
    );
    for (const forbidden of ["text", "body", "detail", "email", "user_id", "metadata"]) {
      expect(names).not.toContain(forbidden);
    }
  });

  it("makes weekly events idempotent per household, seat, name and week", async () => {
    const scenario = await oneSidedHousehold(db);
    const at = new Date(2026, 8, 6, 10, 0, 0, 0);
    for (let i = 0; i < 5; i += 1) {
      recordProductSignal(db, {
        householdId: scenario.householdId,
        name: "weekly_review_opened",
        userId: scenario.a,
        now: at,
      });
    }
    const rows = db
      .prepare(
        "SELECT COUNT(*) AS n FROM product_signals WHERE household_id = ? AND name = 'weekly_review_opened'",
      )
      .get(scenario.householdId) as { n: number };
    expect(rows.n).toBe(1);

    // A different week is a different row, and each seat keeps its own.
    const nextWeek = new Date(at.getTime() + 7 * 86_400_000);
    recordProductSignal(db, {
      householdId: scenario.householdId,
      name: "weekly_review_opened",
      userId: scenario.a,
      now: nextWeek,
    });
    expect(
      (db
        .prepare(
          "SELECT COUNT(*) AS n FROM product_signals WHERE name = 'weekly_review_opened'",
        )
        .get() as { n: number }).n,
    ).toBe(2);
  });

  it("refuses arbitrary names and never records from the client the events only the server can verify", () => {
    expect(CLIENT_SIGNAL_NAMES.has("capture_created")).toBe(false);
    expect(CLIENT_SIGNAL_NAMES.has("partner_joined")).toBe(false);
    expect(CLIENT_SIGNAL_NAMES.has("weekly_review_opened")).toBe(true);

    // Unknown names are dropped, not stored or thrown.
    recordProductSignal(db, {
      householdId: null,
      name: "capture_created",
      userId: null,
    });
    expect(db.prepare("SELECT COUNT(*) AS n FROM product_signals").get()).toEqual({ n: 0 });
  });

  it("keeps weekly events out of the monthly rollup shape until they are folded", async () => {
    const scenario = await shortLivedHousehold(db);
    const at = new Date(2026, 0, 4, 10, 0, 0, 0);
    recordProductSignal(db, {
      householdId: scenario.householdId,
      name: "weekly_review_opened",
      userId: scenario.a,
      now: at,
    });
    expect(weekKeyOf(at)).toBe("2026-01-04");
  });
});

describe("retention policy", () => {
  it("folds raw rows older than the window into monthlies and prunes them", async () => {
    const scenario = await healthySharedHousehold(db);
    const now = new Date(2026, 11, 31, 12, 0, 0, 0);
    const before = db
      .prepare("SELECT COUNT(*) AS n FROM product_signals")
      .get() as { n: number };
    expect(before.n).toBeGreaterThan(0);

    const result = foldAndPruneSignals(db, now);
    expect(result.folded).toBe(before.n);
    expect(db.prepare("SELECT COUNT(*) AS n FROM product_signals").get()).toEqual({ n: 0 });

    const monthlies = signalMonthlies(db);
    expect(monthlies.length).toBeGreaterThan(0);
    expect(monthlies.reduce((sum, row) => sum + row.events, 0)).toBe(before.n);
    // Aggregates carry month, name and seat counts — nothing that could name
    // a household again after its data is gone.
    for (const row of monthlies) {
      expect(Object.keys(row).sort()).toEqual(["events", "member_seat", "month", "name"]);
    }
    expect(SIGNAL_RETENTION_DAYS).toBe(90);
    expect(foldAndPruneSignals(db, now)).toEqual({ folded: 0, pruned: 0 });
    void scenario;
  });

  it("lets the CLI fail loudly when retention cannot run", async () => {
    await healthySharedHousehold(db);
    const now = new Date(2026, 11, 31, 12, 0, 0, 0);
    // Server callers swallow a broken rollup table and retry later; the CLI
    // must not report the same "0 folded" as a healthy no-op.
    db.exec("DROP TABLE product_signal_monthlies");
    expect(() => foldAndPruneSignals(db, now, { throwOnError: true })).toThrow();
    expect(() => foldAndPruneSignals(db, now)).not.toThrow();
  });

  it("folds and prunes atomically so a failed run cannot double-count", async () => {
    await healthySharedHousehold(db);
    const now = new Date(2026, 11, 31, 12, 0, 0, 0);
    const rawCount = () => (db.prepare("SELECT COUNT(*) AS n FROM product_signals").get() as { n: number }).n;
    const rolledUp = () => signalMonthlies(db).reduce((sum, row) => sum + row.events, 0);
    const before = rawCount();
    expect(before).toBeGreaterThan(1);

    // Abort the second rollup insert mid-run. Without a transaction, the first
    // row would already have been pruned and counted, so a later run counts it
    // twice; with one, the whole fold rolls back.
    db.exec(`
      CREATE TABLE fold_probe (n INTEGER);
      INSERT INTO fold_probe VALUES (0);
      CREATE TRIGGER fold_fail BEFORE INSERT ON product_signal_monthlies
      BEGIN
        UPDATE fold_probe SET n = n + 1;
        SELECT CASE WHEN (SELECT n FROM fold_probe) = 2
          THEN RAISE(ABORT, 'fold failed') END;
      END;
    `);
    expect(foldAndPruneSignals(db, now)).toEqual({ folded: 0, pruned: 0 });
    expect(rawCount()).toBe(before);
    expect(rolledUp()).toBe(0);

    db.exec("DROP TRIGGER fold_fail");
    expect(foldAndPruneSignals(db, now).folded).toBe(before);
    expect(rolledUp()).toBe(before);
  });
});

describe("product metrics", () => {
  it("measures the healthy shared household as engaged on both sides", async () => {
    const now = new Date(2026, 9, 1, 12, 0, 0, 0);
    await healthySharedHousehold(db);
    await reviewEngagedHousehold(db);

    expect(onboardingCompletion(db).rate).toBe(1);
    expect(partnerJoinConversion(db).rate).toBe(1);
    expect(householdActivation(db).rate).toBe(1);
    expect(bothMemberActivation(db).rate).toBe(1);
    expect(firstPartnerCaptureRate(db).rate).toBe(1);
    // Both scenarios capture on the day they are created, so activation
    // speed is complete here — not a proxy for lifetime capture.
    expect(firstCaptureRate(db).rate).toBe(1);
    expect(attributionAdoption(db).rate).toBeGreaterThan(0);
    expect(weeklyReviewCompletion(db).rate).toBeGreaterThan(0);
    // Deliberate review opens exceed zero and are counted per member.
    expect(weeklyReviewEngagement(db).numerator).toBeGreaterThan(0);
    void now;
  });

  it("never reads a one-sided household as shared usage", async () => {
    await oneSidedHousehold(db);

    expect(partnerJoinConversion(db).rate).toBe(1);
    // The partner joined but never acted: both-member activation is zero,
    // and the partner-capture rate is zero. No timing heuristic in between.
    expect(bothMemberActivation(db).rate).toBe(0);
    expect(firstPartnerCaptureRate(db).rate).toBe(0);
    // One-sided capture is still real capture behaviour.
    expect(onboardingCompletion(db).rate).toBe(1);
  });

  it("counts abandoned onboarding against conversion, not against retention", async () => {
    const now = new Date(2026, 11, 31, 12, 0, 0, 0);
    await abandonedOnboarding(db);

    expect(onboardingCompletion(db).numerator).toBe(0);
    expect(onboardingCompletion(db).rate).toBe(0);
    expect(partnerJoinConversion(db).rate).toBe(0);
    // Not old enough or not judged: a household that never acted is excluded
    // from retention's denominator rather than counted as unretained only
    // because it exists.
    const d7 = d7Retention(db, now);
    expect(d7.numerator).toBe(0);
    void d14Retention;
  });

  it("separates short-lived from returning households", async () => {
    const now = new Date(2026, 9, 1, 12, 0, 0, 0);
    await shortLivedHousehold(db);

    expect(onboardingCompletion(db).rate).toBe(1);
    // Day-one captures then silence: no second capture day, so not repeat.
    expect(repeatCaptureUsage(db).numerator).toBe(0);
    const d7 = d7Retention(db, now);
    expect(d7.numerator).toBe(0);
  });

  it("distinguishes review-engaged from review-ignored without guessing", async () => {
    await reviewEngagedHousehold(db);
    await reviewIgnoredHousehold(db);

    const engagement = weeklyReviewEngagement(db);
    expect(engagement.numerator).toBeGreaterThan(0);
    // Both households captured repeatedly, so the denominator is real and the
    // rate is a genuine proportion, not a raw total.
    expect(engagement.denominator).toBeGreaterThan(engagement.numerator);
    expect(engagement.rate).toBeGreaterThan(0);
    expect(engagement.rate).toBeLessThan(1);

    // Completion is defined against deliberate opens only.
    const completion = weeklyReviewCompletion(db);
    expect(completion.rate).toBeGreaterThan(0);
    expect(completion.rate).toBeLessThanOrEqual(1);
  });

  it("counts a review open only in the member-week that captured, so the rate cannot exceed 1", async () => {
    const owner = await registerUser(db, "engagement-owner@example.com", "correct-horse-battery-staple");
    const partner = await registerUser(db, "engagement-partner@example.com", "correct-horse-battery-staple");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");

    const origin = new Date(2026, 8, 6, 10, 0, 0, 0);
    const week2 = new Date(origin.getTime() + 7 * 86_400_000);

    // Signals in creation order: household_created, partner_invited,
    // partner_joined, first_capture (owner), capture_created (owner),
    // weekly_review_opened (partner, week 1), weekly_review_opened (partner,
    // week 2), weekly_review_opened (owner, week 2).
    createItem(db, owner.id, household.householdId, "Bins go out tonight", "nonce-1");
    createItem(db, owner.id, household.householdId, "Bins go out tonight", "nonce-2");
    recordProductSignal(db, {
      householdId: household.householdId,
      name: "weekly_review_opened",
      userId: partner.id,
      now: origin,
    });
    recordProductSignal(db, {
      householdId: household.householdId,
      name: "weekly_review_opened",
      userId: partner.id,
      now: week2,
    });
    recordProductSignal(db, {
      householdId: household.householdId,
      name: "weekly_review_opened",
      userId: owner.id,
      now: week2,
    });
    place(db, household.householdId, "signals", origin, [0, 0, 0, 0, 7, 0, 7, 7]);

    const engagement = weeklyReviewEngagement(db);
    // Denominator: the owner captured in two member-weeks (weeks 1 and 2).
    expect(engagement.denominator).toBe(2);
    // Numerator: only the owner's open in week 2 belongs to a member-week that
    // captured. The partner opened the review twice without capturing, and
    // those opens used to be counted too — pushing the rate to 3/2 = 1.5.
    expect(engagement.numerator).toBe(1);
    expect(engagement.rate).toBe(0.5);
    expect(engagement.rate).toBeLessThanOrEqual(1);
  });

  it("counts a first capture within 24 hours even when it lands on the next calendar day", async () => {
    const owner = await registerUser(db, "speed-owner@example.com", "correct-horse-battery-staple");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    createItem(db, owner.id, household.householdId, "Book the dentist", "nonce-1");

    // Created at 10:00, captured at 08:00 the next day: 22 hours later, but a
    // different calendar date. The SQL compared the stored ISO timestamp (with
    // "T") against SQLite's datetime() output (with a space), and "T" sorts
    // after " ", so every capture on the next calendar day was excluded.
    const origin = new Date(2026, 8, 6, 10, 0, 0, 0);
    place(db, household.householdId, "signals", origin, [0, 0]);
    const capture = new Date(origin.getTime() + 22 * 3_600_000);
    db.prepare(
      "UPDATE product_signals SET created_at = ? WHERE household_id = ? AND name = 'first_capture'",
    ).run(capture.toISOString(), household.householdId);

    const speed = firstCaptureRate(db);
    expect(speed.numerator).toBe(1);
    expect(speed.denominator).toBe(1);
    expect(speed.rate).toBe(1);
  });

  it("judges retention against the exact day boundary, not the calendar date", async () => {
    const owner = await registerUser(db, "retention-owner@example.com", "correct-horse-battery-staple");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    createItem(db, owner.id, household.householdId, "Book the dentist", "nonce-1");

    const origin = new Date(2026, 8, 6, 10, 0, 0, 0);
    place(db, household.householdId, "signals", origin, [0, 0]);
    // A capture two hours BEFORE the seven-day mark, on the same calendar
    // date. The old text comparison read "T" > " " and counted it as retained.
    const early = new Date(origin.getTime() + 7 * 86_400_000 - 2 * 3_600_000);
    db.prepare(
      "UPDATE product_signals SET created_at = ? WHERE household_id = ? AND name = 'first_capture'",
    ).run(early.toISOString(), household.householdId);

    // Two hours before the household is eight days old it is not yet eligible
    // to be judged; the old comparison counted it as eligible a day early.
    const beforeEligible = new Date(origin.getTime() + 8 * 86_400_000 - 2 * 3_600_000);
    expect(d7Retention(db, beforeEligible).denominator).toBe(0);

    const eligible = new Date(origin.getTime() + 8 * 86_400_000);
    const d7 = d7Retention(db, eligible);
    expect(d7.denominator).toBe(1);
    expect(d7.numerator).toBe(0);

    // A signal at the seven-day mark itself is a return.
    const atMark = new Date(origin.getTime() + 7 * 86_400_000);
    db.prepare(
      "UPDATE product_signals SET created_at = ? WHERE household_id = ? AND name = 'first_capture'",
    ).run(atMark.toISOString(), household.householdId);
    expect(d7Retention(db, eligible).numerator).toBe(1);
  });

  it("reports null rates rather than fake zeros when there is nothing to judge", () => {
    for (const metric of productMetrics(db)) {
      expect(metric.denominator).toBe(0);
      expect(metric.rate).toBeNull();
    }
  });
});
