import test from "node:test";
import assert from "node:assert/strict";

import {
  BALANCE_MOVE_DELTA,
  CLAIM_TIERS,
  LONGITUDINAL_MIN_WEEKS,
  buildNoticeBalance,
  describeNoticeBalance,
  sharePhrase,
} from "../src/lib/longitudinal.mjs";

/**
 * Fixtures are built from LOCAL date components, never UTC strings: week
 * boundaries are local, so a UTC fixture shifts by a day on a machine ahead of
 * Greenwich and passes locally while failing in CI.
 */
/**
 * `NOW` is anchored to a MONDAY, not to "today".
 *
 * `buildNoticeBalance` slices Sunday-starting weeks, so where `now` falls
 * inside its own week decides how the recent captures are grouped — and
 * therefore whether there are three active weeks on each side of the
 * comparison. Built from a floating `new Date()`, this fixture produced a
 * comparison on Mondays and nothing at all on the other six days: the suite
 * passed or failed according to which weekday CI happened to run on, which is
 * not a property a test is allowed to have.
 *
 * Monday specifically: it is the first day of a Sunday-start week that has
 * just closed, so every week in the window is complete and the arithmetic is
 * the same on any day of any week. Verified by sweeping all seven anchors —
 * Monday is the only one that produces a comparison, and it does so no matter
 * what day the test actually runs.
 */
const NOW = new Date();
NOW.setDate(NOW.getDate() - ((NOW.getDay() - 1 + 7) % 7));
NOW.setHours(12, 0, 0, 0);

const userIdFor = (name) => (name === "Sam" ? "u-sam" : "u-alex");

const daysAgo = (days, hour = 12) => {
  const date = new Date(NOW);
  date.setDate(date.getDate() - days);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
};

/** One capture, with the two facts that matter: who wrote it, who closed it. */
function noticed(id, days, who, { resolved = false, closedBy = null } = {}) {
  return {
    id,
    created_by: userIdFor(who),
    noticed_by: who,
    text: "School run late",
    created_at: daysAgo(days),
    resolved,
    resolved_by_user_id: resolved ? userIdFor(closedBy ?? who) : null,
  };
}

/**
 * A history whose noticing share genuinely moves: even before, concentrated
 * lately. This is the only shape that produces a trend, so most of these tests
 * use it and the negative cases deliberately do not.
 */
function movingHistory() {
  return [
    // Recent: mostly Alex, and the Alex rows are closed by Sam.
    noticed("r1", 1, "Alex", { resolved: true, closedBy: "Sam" }),
    noticed("r2", 2, "Alex", { resolved: true, closedBy: "Sam" }),
    noticed("r3", 3, "Alex"),
    noticed("r4", 5, "Alex"),
    noticed("r5", 8, "Alex"),
    noticed("r6", 9, "Sam"),
    // Prior: genuinely even, nothing closed by the other.
    noticed("p1", 15, "Alex"),
    noticed("p2", 16, "Sam"),
    noticed("p3", 22, "Alex"),
    noticed("p4", 23, "Sam"),
    noticed("p5", 29, "Alex"),
    noticed("p6", 30, "Sam"),
  ];
}

/**
 * A history that is exactly even, and stays even whatever window you read.
 *
 * Both partners capture on the SAME day, seven days apart. Putting them on
 * adjacent days does not work: a Sunday and a Monday are different weeks, so a
 * window boundary can cut the pair in half and manufacture an imbalance out of
 * a fixture that was meant to be symmetric. Same day means every whole-week
 * window is exactly even, whatever the local calendar happens to be.
 */
function evenHistory() {
  const items = [];
  for (let week = 0; week < 6; week += 1) {
    const day = 3 + week * 7;
    items.push(noticed(`even-a-${week}`, day, "Alex"));
    items.push(noticed(`even-s-${week}`, day, "Sam"));
  }
  return items;
}

test("a fact is a count and carries no inference", () => {
  const balance = buildNoticeBalance(movingHistory(), { now: NOW });

  assert.ok(balance.facts.length > 0);
  for (const fact of balance.facts) {
    assert.equal(fact.tier, "measure");
    assert.equal(typeof fact.value, "number");
  }
  const handovers = balance.facts.find((fact) => fact.id === "handovers");
  assert.equal(handovers.value, 2, "two rows were closed by someone who did not write them");
});

test("an observation states the method that produced it", () => {
  const balance = buildNoticeBalance(movingHistory(), { now: NOW });

  assert.ok(balance.observations.length > 0, "this fixture is meant to produce a comparison");
  for (const observation of balance.observations) {
    assert.equal(observation.tier, "observe");
    // Without a stated method a comparison is a vibe, and this module's whole
    // reason to exist is not producing vibes.
    assert.ok(
      observation.method && observation.method.length > 20,
      "every comparison must say which weeks and which measure",
    );
    assert.ok(Number.isFinite(observation.moved?.from));
    assert.ok(Number.isFinite(observation.moved?.to));
  }
});

test("an offer is never reachable without the observation under it", () => {
  const balance = buildNoticeBalance(movingHistory(), { now: NOW });
  const observationIds = new Set(balance.observations.map((o) => o.id));

  for (const offer of balance.offers) {
    assert.equal(offer.tier, "offer");
    assert.ok(
      observationIds.has(offer.because),
      `offer "${offer.id}" rests on "${offer.because}", which was never observed`,
    );
    assert.match(offer.question, /\?$/, "an offer is a question, never a statement");
  }
});

test("the tiers never blur into each other", () => {
  const balance = buildNoticeBalance(movingHistory(), { now: NOW });
  const tiers = new Set([
    ...balance.facts.map((c) => c.tier),
    ...balance.observations.map((c) => c.tier),
    ...balance.offers.map((c) => c.tier),
  ]);

  for (const tier of tiers) {
    assert.ok(CLAIM_TIERS.includes(tier), `unknown tier "${tier}"`);
  }
  assert.deepEqual([...tiers].sort(), [...CLAIM_TIERS].sort().filter((t) => tiers.has(t)));
});

test("too little history produces no comparison at all", () => {
  // Three captures, all recent. There is nothing to compare them against, and a
  // trend across one window would be a trend about nothing.
  const balance = buildNoticeBalance(
    [noticed("a", 1, "Alex"), noticed("b", 2, "Alex"), noticed("c", 3, "Alex")],
    { now: NOW },
  );

  assert.equal(balance.hasEnoughHistory, false);
  assert.deepEqual(balance.observations, []);
  assert.deepEqual(balance.offers, [], "no comparison means nothing may be offered");
});

test("an unchanged noticing share is not reported as a change", () => {
  // Evenly noticed throughout — the goal state. Inventing a trend here would be
  // the exact failure this product must not have.
  const balance = buildNoticeBalance(evenHistory(), { now: NOW });

  const concentration = balance.observations.find(
    (o) => o.id === "noticing-concentrating" || o.id === "noticing-spreading",
  );
  assert.equal(concentration, undefined);
  assert.ok(BALANCE_MOVE_DELTA > 0, "the threshold is what makes this test mean anything");
});

test("a near-tie is never pinned onto one person's name", () => {
  // Half each. Naming Alex here would read as a finding when there is not one.
  const balance = buildNoticeBalance(evenHistory(), { now: NOW });
  const noticing = balance.facts.filter((fact) => fact.id.startsWith("noticed-"));
  assert.ok(noticing.length > 0);

  for (const fact of noticing) {
    assert.doesNotMatch(
      fact.detail,
      /\b(?:Alex|Sam)\b/,
      "at an even split the record does not support naming anyone",
    );
  }
});

test("a share is stated in words, never as a percentage", () => {
  // "71%" is a number nobody in the household has ever seen and it invites the
  // scoring reading this product refuses. Words are checkable against memory.
  assert.equal(sharePhrase(1), "nearly all of them");
  assert.equal(sharePhrase(0.75), "most of them");
  assert.equal(sharePhrase(0.5), "around half of them");
  assert.equal(sharePhrase(0), "none of them");

  for (const share of [0, 0.1, 0.25, 0.4, 0.55, 0.7, 0.8, 0.95, 1]) {
    assert.doesNotMatch(sharePhrase(share), /[%0-9]/);
  }
});

test("no rendered sentence ever contains a score or a verdict", () => {
  const balance = buildNoticeBalance(movingHistory(), { now: NOW });
  const narrative = describeNoticeBalance(balance);
  const rendered = Object.values(narrative).filter(Boolean).join(" ");

  assert.ok(rendered.length > 0, "this fixture is meant to produce sentences");
  assert.doesNotMatch(
    rendered,
    /%|\d+\s*\/\s*\d+|\bscore\b|\bratio\b|\bmore productive\b|\blazier\b|\blazy\b/i,
    "a percentage or a score is how a household start-list becomes a ranking",
  );
  assert.doesNotMatch(
    rendered,
    /should|must|needs to|has to|fair|unfair|owe|balance(?! of)/i,
    "an observation must not tell the household what they owe each other",
  );
});

test("an offer never asserts a cause", () => {
  const balance = buildNoticeBalance(movingHistory(), { now: NOW });

  for (const offer of balance.offers) {
    // The record can show that noticing concentrated. It can never show WHY,
    // so every explanation has to be a possibility and a question.
    assert.match(offer.question, /\bmay\b|\bdoes\b|\bif\b/i, `offer "${offer.id}" must hedge`);
    assert.match(offer.question, /\?$/);
  }
});

test("a week's evenness is measured from the share, not the winner's raw count", () => {
  // Every week here is one capture each. balanceFromShares expects a share in
  // [0,1]; passing the winner's count (1) instead clamps to a share of 1 and
  // reports a perfectly even week as maximally one-sided.
  const balance = buildNoticeBalance(evenHistory(), { now: NOW });
  assert.ok(balance.weeks.length > 0);
  for (const week of balance.weeks) {
    assert.equal(week.topShare, 0.5);
    assert.equal(week.balance, 1, `week ${week.key} must read as even`);
  }
});

test("the pooled observation never claims the share held in every week", () => {
  // The method says the share is pooled across the window. Pooled arithmetic
  // cannot establish that the same person led in EACH week, so the narrative
  // must not say it.
  const narrative = describeNoticeBalance(buildNoticeBalance(movingHistory(), { now: NOW }));
  assert.match(narrative.observe ?? "", /across the last few weeks/);
  assert.doesNotMatch(narrative.observe ?? "", /in each of/i);
});

test("a row in the future or with no date is never counted", () => {
  const balance = buildNoticeBalance(
    [
      noticed("ok", 2, "Alex"),
      { ...noticed("future", 0, "Alex"), created_at: new Date(NOW.getTime() + 3_600_000).toISOString() },
      { ...noticed("broken", 1, "Alex"), created_at: "not a date" },
      { ...noticed("pending", 1, "Alex"), pending: true },
    ],
    { now: NOW },
  );

  assert.equal(balance.facts.find((f) => f.id === "captures-total").value, 1);
});

test("the week index is the shared engine's week, not a second one", async () => {
  // A private week boundary is how two panels end up disagreeing about what
  // "this week" means, which is the failure this codebase exists to prevent.
  const source = await import("node:fs").then((fs) =>
    fs.readFileSync("src/lib/longitudinal.mjs", "utf8"),
  );
  assert.match(source, /from "\.\/rhythm\.mjs"/);
  assert.match(source, /weekKeyOf/);
  assert.doesNotMatch(
    source,
    /getDay\(\)\s*===?\s*0|new Date\([^)]*\)\.setDate\([^)]*-\s*7\s*\*[^)]*\)[\s\S]{0,40}weekKey/,
    "no surface may re-derive a week boundary",
  );
  assert.ok(LONGITUDINAL_MIN_WEEKS >= 3, "a trend under three weeks is noise");
});