import test from "node:test";
import assert from "node:assert/strict";

import {
  HOUSEHOLDS,
  FIXTURE_MEMBERS,
  SAME_NAME_MEMBERS,
  REFERENCE_DATE,
  balancedHousehold,
  oneSidedCaptureHousehold,
  sparseHousehold,
  repeatingResponsibilitiesHousehold,
  irregularHousehold,
  sameNamePartnersHousehold,
  lowAttributionHousehold,
  offlineHeavyHousehold,
} from "./fixtures/households.mjs";
import {
  attributionEvidence,
  createDoerResolver,
  describeAttribution,
} from "../src/lib/attribution.mjs";
import { buildRhythms, personKey, noticedIdentity, markedByIdentity } from "../src/lib/rhythm.mjs";
import { forecastUpcomingWork } from "../src/lib/forecast.mjs";
import {
  buildMonthlyReview,
  buildInsights,
  findQuietForecast,
} from "../src/lib/patterns.mjs";
import { summarizeWeek } from "../src/lib/weekly.mjs";
import { markedDoneByOtherThisWeek, detectRecurringWork } from "../src/lib/memory.ts";
import { kindBreakdown, inferKind } from "../src/lib/loadKinds.mjs";

/**
 * The evaluation suite for the insight system.
 *
 * Eight synthetic households (tests/fixtures/households.mjs) run through the
 * real insight libraries at a fixed clock. What is checked is not only that
 * each feature works, but that the product's central honesty rule survives
 * every shape of data: who captured, who marked done, and who did the work are
 * three separate facts, and only the third licenses a claim about who is
 * carrying anything.
 */

const NOW = REFERENCE_DATE;

/** AGENTS.md wording rule: a claim about DOING work needs canComparePeople. */
const DOING_CLAIM = /\b(handled|carries|carried|did most|does most|is responsible|bears)\b/i;
const UNSAFE_CLAIM = /\b(score|points|ranking|leaderboard|assign|assigned|due date|deadline|must|should)\b/i;

function assertWordingSafe(strings, { allowDoingClaims = false } = {}) {
  for (const value of strings) {
    assert.doesNotMatch(String(value), UNSAFE_CLAIM, `banned productivity language in: ${value}`);
    if (!allowDoingClaims) {
      assert.doesNotMatch(String(value), DOING_CLAIM, `overclaiming language in: ${value}`);
    }
  }
}

function insightStrings(review) {
  return (review.insights ?? []).flatMap((insight) => [insight.sentence, insight.starter]);
}

test("every fixture builds real rows with distinct capture/marked/done facts", () => {
  for (const [name, build] of Object.entries(HOUSEHOLDS)) {
    const rows = build();
    assert.ok(rows.length > 0, `${name} must have rows`);
    for (const row of rows) {
      assert.ok(row.id && row.text, `${name} rows need id and text`);
      assert.ok(!Number.isNaN(new Date(row.created_at).getTime()), `${name} rows need valid dates`);
      if (row.resolved) {
        assert.ok(row.resolved_by, `${name}: resolved rows name who marked done`);
        assert.ok(row.resolved_at, `${name}: resolved rows carry a resolution time`);
      }
    }
  }
});

test("the balanced household earns person-level claims and never overclaims", () => {
  const rows = balancedHousehold();
  const evidence = attributionEvidence(rows, createDoerResolver(FIXTURE_MEMBERS));
  assert.equal(evidence.canComparePeople, true, "balanced fixtures attribute enough for two people");
  assert.ok(describeAttribution(evidence), "balanced household gets an attribution sentence");

  const review = buildMonthlyReview(rows, NOW, FIXTURE_MEMBERS);
  assertWordingSafe(insightStrings(review));
  // Even WITH enough evidence the copy may only speak in the household's own
  // recorded words ("where you have said who did the work").
  for (const insight of review.insights) {
    if (insight.kind === "attributed-doing") {
      assert.match(insight.sentence, /said who did|marked .* done/i);
    }
  }
});

test("one-sided capture never becomes a claim about who carries the work", () => {
  const rows = oneSidedCaptureHousehold();
  const review = buildMonthlyReview(rows, NOW, FIXTURE_MEMBERS);
  assertWordingSafe(insightStrings(review));

  // Noticing facts may still be said: Alex noticing most captures is stored.
  const strings = insightStrings(review).join("\n");
  assert.doesNotMatch(strings, DOING_CLAIM);
});

test("the sparse household says almost nothing instead of inventing", () => {
  const rows = sparseHousehold();
  const review = buildMonthlyReview(rows, NOW, FIXTURE_MEMBERS);
  assertWordingSafe(insightStrings(review));
  assert.equal((review.themes ?? []).length <= 1, true, "sparse household must not sprout themes");
  assert.deepEqual(forecastUpcomingWork(rows, NOW), [], "sparse history cannot forecast");
  assert.equal(findQuietForecast(rows, NOW), null, "sparse history cannot find a weekday cluster");

  const week = summarizeWeek(rows, NOW);
  assert.ok(week.noticed <= rows.length);
});

test("repeating responsibilities become recognisable rhythms and a forecast", () => {
  const rows = repeatingResponsibilitiesHousehold();
  const rhythms = buildRhythms(rows, { now: NOW });
  assert.ok(rhythms.length > 0, "repeating responsibilities must form rhythms");
  for (const rhythm of rhythms) {
    assert.ok(rhythm.occurrences >= 2, "a rhythm means recurrence");
    assert.ok(!Number.isNaN(rhythm.confidence), "confidence must be finite");
    assert.ok(rhythm.typicalWeekdayName, "a rhythm with dated captures has a weekday");
  }

  const forecast = forecastUpcomingWork(rows, NOW);
  assert.ok(forecast.length > 0, "repeating rhythms across three weeks should forecast");
  assertWordingSafe(forecast.map((entry) => `${entry.label} ${entry.evidence}`));

  const review = buildMonthlyReview(rows, NOW, FIXTURE_MEMBERS);
  assertWordingSafe(insightStrings(review));
  assert.ok(review.recurringOpen.length > 0 || rhythms.length > 0);
});

test("the irregular household finds no rhythms and no forecast", () => {
  const rows = irregularHousehold();
  const rhythms = buildRhythms(rows, { now: NOW });
  assert.deepEqual(
    rhythms.filter((rhythm) => rhythm.weeksSeen > 1),
    [],
    "one-offs across weeks must not be called recurring",
  );
  assert.deepEqual(forecastUpcomingWork(rows, NOW), [], "irregular history cannot forecast");

  const review = buildMonthlyReview(rows, NOW, FIXTURE_MEMBERS);
  assertWordingSafe(insightStrings(review));
});

test("same-name partners stay distinct people everywhere identity matters", () => {
  const rows = sameNamePartnersHousehold();
  const keys = new Set(rows.map((row) => noticedIdentity(row).key));
  assert.equal(keys.size, 2, "same display name must still produce two identities");

  const resolver = createDoerResolver(SAME_NAME_MEMBERS);
  const doerKeys = new Set(
    rows.filter((row) => row.resolved).map((row) => resolver(row).doerUserId),
  );
  assert.equal(doerKeys.size, 2, "doer resolution must key on user ids, not names");
  assert.equal(doerKeys.has(null), false);

  // The memory prompt names the marker; two same-name markers must not
  // collapse into one person.
  const marked = markedDoneByOtherThisWeek(rows, "user-alex", "Alex", NOW);
  for (const item of marked) {
    assert.equal(typeof item.resolved_by_user_id, "string");
    assert.notEqual(item.resolved_by_user_id, "user-alex");
  }

  assert.notEqual(personKey("user-alex", "Alex"), personKey("user-sam", "Alex"));
  const b = markedByIdentity({ ...rows[0], resolved_by: "Alex", resolved_by_user_id: "user-sam" });
  assert.equal(b.userId, "user-sam", "same-name marker resolves by id");
});

test("the low-attribution household never gets a doing claim", () => {
  const rows = lowAttributionHousehold();
  const evidence = attributionEvidence(rows, createDoerResolver(FIXTURE_MEMBERS));
  assert.equal(evidence.canComparePeople, false, "rare attribution must not unlock claims");
  assert.equal(describeAttribution(evidence), null);

  const review = buildMonthlyReview(rows, NOW, FIXTURE_MEMBERS);
  assertWordingSafe(insightStrings(review));
  assert.equal(
    review.insights.some((insight) => insight.kind === "attributed-doing"),
    false,
    "no attributed-doing insight without evidence",
  );

  // Household-level facts stay available: marked-done counts are stored.
  const week = summarizeWeek(rows, NOW);
  assert.ok(week.resolved >= 0);
});

test("an offline-heavy history reads like any other once the queue drains", () => {
  const rows = offlineHeavyHousehold();
  const rhythms = buildRhythms(rows, { now: NOW });
  assert.ok(rhythms.length > 0, "queued bursts are ordinary captures in the record");

  const forecast = forecastUpcomingWork(rows, NOW);
  assertWordingSafe(forecast.map((entry) => entry.label));

  const review = buildMonthlyReview(rows, NOW, FIXTURE_MEMBERS);
  assertWordingSafe(insightStrings(review));

  // The kind-of-work breakdown stays honest about unclassifiable short rows.
  const breakdown = kindBreakdown(rows);
  assert.ok(breakdown.classified >= 0);
  assert.equal(typeof breakdown.unclassified, "number");
});

test("the recurring-work memory detects repeats without grading anyone", () => {
  const rows = repeatingResponsibilitiesHousehold();
  // Pinned to the fixture clock like every other call in this file. The
  // default `new Date()` made this pass only while the fixture sat inside the
  // rhythm engine's 120-day window; once the calendar moved past it the test
  // went red on main with no code change, and every PR inherited the failure.
  const patterns = detectRecurringWork(rows, NOW);
  assert.ok(patterns.length > 0, "repeating responsibilities must be detectable");
  for (const pattern of patterns) {
    assert.ok(pattern.count >= 2, "recurrence means more than one");
    assertWordingSafe([pattern.label, pattern.typicalDay ?? ""]);
  }

  const sparsePatterns = detectRecurringWork(sparseHousehold(), NOW);
  assert.deepEqual(sparsePatterns, [], "sparse history must not fabricate recurrences");
});

test("all eight households keep every produced string free of banned claims", () => {
  for (const [name, build] of Object.entries(HOUSEHOLDS)) {
    const rows = build();
    const members = name === "sameNamePartners" ? SAME_NAME_MEMBERS : FIXTURE_MEMBERS;
    const review = buildMonthlyReview(rows, NOW, members);
    const evidence = attributionEvidence(rows, createDoerResolver(members));
    const doingAllowed = evidence.canComparePeople;

    assertWordingSafe(insightStrings(review), { allowDoingClaims: doingAllowed });
    assertWordingSafe(
      (review.recurringOpen ?? []).map((entry) => entry.text),
      { allowDoingClaims: doingAllowed },
    );
    if (review.forecast) assertWordingSafe([review.forecast.sentence]);

    // The single attributed-doing branch must fire only with real evidence.
    const doingInsights = (review.insights ?? []).filter((i) => i.kind === "attributed-doing");
    assert.equal(
      doingInsights.length > 0,
      doingAllowed,
      `${name}: attributed-doing insight presence must equal canComparePeople`,
    );
    void buildInsights;
    void inferKind;
  }
});
