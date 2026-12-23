import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { buildMonthlyReview, findRecurringOpen } from "../src/lib/patterns.mjs";
import { buildWeeklyReview, buildWhatWasInvisible } from "../src/lib/weeklyReview.mjs";

const NOW = new Date("2026-12-23T12:00:00");
const userIdFor = (name) => (name === "Sam" ? "u-sam" : "u-alex");
const daysAgo = (days, hour = 12) => {
  const date = new Date(NOW);
  date.setDate(date.getDate() - days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

const captured = (id, text, days, who, extra = {}) => ({
  id,
  text,
  created_at: daysAgo(days),
  created_by: userIdFor(who),
  noticed_by: who,
  resolved: false,
  resolved_by: null,
  resolved_by_user_id: null,
  resolved_at: null,
  resolution_scope: null,
  carried_by_user_id: null,
  retracted_at: null,
  ...extra,
});

const weekly = (id, text, days, resolved, who = "Alex") =>
  captured(id, text, days, who, {
    resolved,
    resolved_by: resolved ? who : null,
    resolved_by_user_id: resolved ? userIdFor(who) : null,
    resolved_at: resolved ? daysAgo(days - 0.5) : null,
  });

const TWO = [
  { user_id: "u-alex", display_name: "Alex" },
  { user_id: "u-sam", display_name: "Sam" },
];

const bins = () => [
  weekly("a", "Put the bins out", 15, true),
  weekly("b", "Put the bins out", 8, true),
  weekly("c", "Put the bins out", 1, false),
];
const carried = [{ label: "Put the bins out", carried_by_user_id: userIdFor("Alex") }];

test("a claimed responsibility is not a recurring open loose end in the monthly review", () => {
  // A household that has said "the bins are mine" has settled it. The monthly
  // review ignored the carries and still called it unresolved, while the same
  // screen's still-open step counted it as carried and the closing step
  // excluded it as agreed.
  const items = bins();

  const unclaimed = buildMonthlyReview(items, NOW, TWO);
  assert.equal(
    unclaimed.recurringOpen.length,
    1,
    "the fixture must be a recurring loose end before carries are applied",
  );
  assert.ok(unclaimed.insights.some((insight) => insight.kind === "recurring-open"));

  const claimed = buildMonthlyReview(items, NOW, TWO, carried);
  assert.deepEqual(claimed.recurringOpen, []);
  assert.equal(
    claimed.insights.some((insight) => insight.kind === "recurring-open"),
    false,
    "a settled responsibility must not be called unresolved",
  );
  for (const insight of claimed.insights) {
    assert.doesNotMatch(`${insight.sentence} ${insight.starter}`, /bins/i);
  }
});

test("step 3 does not call a settled responsibility unresolved", () => {
  const items = bins();

  const unclaimed = buildWhatWasInvisible(items, TWO, NOW);
  assert.ok(
    unclaimed.observations.some((observation) => observation.id === "recurring-open"),
    "the fixture must surface the loose-end observation before carries are applied",
  );

  const claimed = buildWhatWasInvisible(items, TWO, NOW, carried);
  assert.equal(
    claimed.observations.some((observation) => observation.id === "recurring-open"),
    false,
  );
  for (const observation of claimed.observations) {
    assert.doesNotMatch(`${observation.sentence} ${observation.starter}`, /bins/i);
  }

  const review = buildWeeklyReview(items, NOW, TWO, {
    carries: carried,
    viewerId: userIdFor("Alex"),
  });
  assert.equal(
    review.invisible.observations.some((observation) => observation.id === "recurring-open"),
    false,
    "the whole review must agree with its own still-open step",
  );
  assert.equal(review.stillOpen.carriedCount, 1);
  assert.equal(review.stillOpen.unheldCount, 0);
  assert.equal(
    review.nextWeek.candidates.some((candidate) => /bins/i.test(candidate.label)),
    false,
  );
});

test("a claimed responsibility does not silence a different unclaimed rhythm", () => {
  const items = [
    ...bins(),
    weekly("d", "School forms", 9, false, "Sam"),
    weekly("e", "School forms", 2, false, "Sam"),
  ];

  const review = buildMonthlyReview(items, NOW, TWO, carried);
  assert.equal(review.recurringOpen.length, 1);
  assert.match(review.recurringOpen[0].text, /School forms/i);
  const insight = review.insights.find((entry) => entry.kind === "recurring-open");
  assert.ok(insight);
  assert.match(insight.sentence, /School forms/i);
  assert.doesNotMatch(`${insight.sentence} ${insight.starter}`, /bins/i);
});

test("carries match through sameResponsibility, not exact wording", () => {
  const items = bins();
  const nearWording = [{ label: "put bins out!", carried_by_user_id: userIdFor("Alex") }];

  const review = buildMonthlyReview(items, NOW, TWO, nearWording);
  assert.deepEqual(review.recurringOpen, []);
  assert.equal(review.insights.some((insight) => insight.kind === "recurring-open"), false);
});

test("findRecurringOpen itself respects carries", () => {
  const items = bins();
  const endMs = new Date("2027-01-01T00:00:00").getTime();

  assert.equal(findRecurringOpen(items, endMs, NOW).length, 1);
  assert.equal(findRecurringOpen(items, endMs, NOW, carried).length, 0);
});

test("the review component passes its carries to the monthly review and step 3", () => {
  const source = readFileSync(
    new URL("../src/components/WeeklyReview.tsx", import.meta.url),
    "utf8",
  );

  assert.match(
    source,
    /buildWhatWasInvisible\(\s*\w+\s*,\s*members\s*,\s*now\s*,\s*carries\s*\)/,
    "the carries prop must reach buildWhatWasInvisible",
  );
  assert.match(
    source,
    /buildMonthlyReview\(\s*\w+\s*,\s*now\s*,\s*members\s*,\s*carries\s*\)/,
    "the carries prop must reach buildMonthlyReview",
  );
});
