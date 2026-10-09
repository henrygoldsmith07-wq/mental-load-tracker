import test from "node:test";
import assert from "node:assert/strict";

import {
  DRIFT_MIN_WEEKS,
  DRIFT_NOTICING_SHARE,
  RESPONSIBILITY_MAX_DAYS_SINCE,
  RESPONSIBILITY_MIN_SIGHTINGS,
  buildResponsibilities,
  describeDrift,
  detectDrift,
  withResponsibilityCarries,
} from "../src/lib/responsibilities.mjs";
import { sameResponsibility } from "../src/lib/rhythm.mjs";

const NOW = new Date("2026-10-04T12:00:00");
const DAY = 86_400_000;
const daysAgo = (days) => new Date(NOW.getTime() - days * DAY).toISOString();

/**
 * Fixtures build from LOCAL date components, never UTC strings: week
 * boundaries are local, so a UTC fixture shifts by a day east of Greenwich and
 * passes locally while failing in CI.
 */
function daysAgoLocal(days, hour = 12, minute = 0) {
  const date = new Date(NOW);
  date.setDate(date.getDate() - days);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

const noticedBy = (id, name) => ({ id, created_by: id, noticed_by: name });

/** Stable user ids for the two partners, so same-named people stay distinct. */
const userIdFor = (name) => (name === "Sam" ? "u-sam" : "u-alex");

/**
 * Drift is only ever reported for a household that genuinely has two people, so
 * every drift test passes membership explicitly. There is no path by which a
 * solo household can reach this by accident — see the solo-household test.
 */
const TWO_PEOPLE = [{ user_id: "u-alex" }, { user_id: "u-sam" }];
const ALONE = [{ user_id: "u-alex" }];

const drift = (items, carries = [], options = {}) =>
  detectDrift(items, carries, { now: NOW, members: TWO_PEOPLE, ...options });

/**
 * A responsibility the rhythm engine genuinely groups. The wording matters:
 * the matcher needs real token overlap, and inventing phrasings that do not
 * cluster would test a fixture rather than the feature.
 */
const supplies = (id, days, who) => ({
  id,
  created_by: userIdFor(who),
  noticed_by: who,
  text: "Household supplies run",
  created_at: daysAgoLocal(days),
});

test("drift fires for the household that needs it most: one person noticing, one silent", () => {
  // The case this feature was written for, and the case it used to be blind to.
  //
  // Alex notices the bins five weeks running. Sam has joined the household and
  // has not captured or closed anything — which is EXACTLY what drift measures.
  // But the product derived "who exists in this household" by scanning the item
  // record, where Sam appears in no row, so the household read as a household
  // of one and `detectDrift` refused to speak. The quieter partner's silence
  // was the evidence, and the derivation read that silence as absence.
  const bins = [0, 7, 14, 21, 28].map((d, i) => ({
    id: `b${i}`,
    created_by: "u-alex",
    noticed_by: "Alex",
    text: "Bins need putting out",
    created_at: daysAgoLocal(d),
  }));

  const fromRecord = [{ user_id: "u-alex" }];
  const fromRoster = [{ user_id: "u-alex" }, { user_id: "u-sam" }];

  assert.equal(
    detectDrift(bins, [], { now: NOW, members: fromRecord }).observations.length,
    0,
    "reading the count off the item record silences drift — the bug",
  );
  assert.equal(
    detectDrift(bins, [], { now: NOW, members: fromRoster }).observations.length,
    1,
    "reading it off the membership table speaks — the fix",
  );

  // And a genuinely solo household must still stay silent. The fix widens the
  // gate to the truth, not to everyone; this is the assertion that proves it.
  assert.equal(
    detectDrift(bins, [], { now: NOW, members: [{ user_id: "u-alex" }] }).observations.length,
    0,
    "a person living alone is still not imbalanced",
  );
});

test("a responsibility is a thing that keeps coming back, not a single capture", () => {
  const items = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 10, "Alex"),
    supplies("s3", 19, "Alex"),
    { ...noticedBy("d", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(3) },
  ];

  const responsibilities = buildResponsibilities(items, { now: NOW });
  const found = responsibilities.find((r) => sameResponsibility(r.label, "Household supplies"));

  assert.ok(found, "a repeatedly-noticed standing thing is a responsibility");
  assert.ok(found.sightings >= RESPONSIBILITY_MIN_SIGHTINGS);
  // The one-off is not a responsibility. That distinction is the whole point:
  // groceries come back, "chase the pharmacy" is an event.
  assert.equal(
    responsibilities.some((r) => sameResponsibility(r.label, "School form")),
    false,
  );
});

test("a responsibility nobody has mentioned in months is history, not load", () => {
  const stale = RESPONSIBILITY_MAX_DAYS_SINCE + 30;
  const items = [
    supplies("s1", stale - 1, "Alex"),
    supplies("s2", stale, "Alex"),
  ];

  assert.deepEqual(
    buildResponsibilities(items, { now: NOW }),
    [],
    "naming a responsibility nobody mentions in months would invent work to worry about",
  );
});

test("a carry is found again by the engine's matcher, not by string equality", () => {
  // The rhythm labels a responsibility one way; the household records the carry
  // using their own wording. Comparing strings directly would silently drop it
  // and the household would think they had agreed something they had not.
  const items = [supplies("s1", 1, "Alex"), supplies("s2", 10, "Alex")];
  const carried = withResponsibilityCarries(items, [
    { label: "Supplies", carried_by_user_id: "u-alex", carried_at: daysAgo(0) },
  ]);

  assert.equal(carried.length, 2);
  assert.ok(carried.every((item) => item.responsibility_carried_by === "u-alex"));
});

test("a carry never writes itself onto the item row", () => {
  const items = [supplies("s1", 1, "Alex")];
  const carried = withResponsibilityCarries(items, [
    { label: "Household supplies", carried_by_user_id: "u-alex" },
  ]);

  // The standing agreement must not become a claim about this one capture.
  assert.equal(carried[0].carried_by_user_id, undefined);
  assert.equal(items[0].carried_by_user_id, undefined, "inputs are never mutated");
});

test("drift is named when noticing lands on one person and nobody has it", () => {
  // The canonical case: one person brings up this responsibility every single
  // time. Nothing else about the household needs to be wrong for this to be
  // worth surfacing — the load is invisible precisely because it recurs.
  const items = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Alex"),
    supplies("s3", 15, "Alex"),
    supplies("s4", 22, "Alex"),
    // Enough for a second responsibility to exist, so the household is real.
    { ...noticedBy("e", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(2) },
    { ...noticedBy("f", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(9) },
  ];

  const { observations } = drift(items);
  const observed = observations.find((o) => sameResponsibility(o.label, "Household supplies"));

  assert.ok(observed, "one-sided noticing with nobody holding it is the pattern worth naming");
  assert.equal(observed.noticedMostlyBy.userId, "u-alex");
  assert.equal(observed.noticedCount, 4);
  assert.equal(observed.sightings, 4);
  assert.ok(observed.weeksSeen >= DRIFT_MIN_WEEKS);
});

test("somebody saying they have it settles it, however lopsided the noticing", () => {
  const items = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Alex"),
    supplies("s3", 15, "Alex"),
    supplies("s4", 22, "Alex"),
    { ...noticedBy("e", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(2) },
    { ...noticedBy("f", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(9) },
  ];

  // One person noticing and the other doing is a fair division of labour that
  // needs no comment from the app. Naming it would be inventing a problem.
  const carried = [{ label: "Household supplies", carried_by_user_id: "u-sam" }];
  const { observations } = drift(items, carried);

  assert.equal(
    observations.some((o) => sameResponsibility(o.label, "Household supplies")),
    false,
  );
});

test("evenly noticed work is not drift", () => {
  const items = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Sam"),
    supplies("s3", 15, "Alex"),
    supplies("s4", 22, "Sam"),
  ];

  const { observations } = drift(items);
  assert.deepEqual(observations, [], "a shared noticing load is the goal, not the problem");
});

test("a few weeks of anything is not yet a pattern", () => {
  // Same imbalance, too short a run to mean anything. One bad week happens.
  const items = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Alex"),
    { ...noticedBy("e", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(2) },
    { ...noticedBy("f", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(9) },
  ];

  const { observations } = drift(items);
  assert.deepEqual(observations, [], "below the bar it is noise, and naming it reads as an accusation");
});

test("the noticing bar is a real threshold, not decoration", () => {
  // Five sightings of one responsibility, four of them Alex. Four in five clears
  // the bar; three in five does not. The exact line matters, because a bar that
  // quietly drifts down is how a product starts accusing people.
  const sightings = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Alex"),
    supplies("s3", 15, "Alex"),
    supplies("s4", 22, "Alex"),
    supplies("s5", 36, "Sam"),
  ];
  const aboveBar = sightings;
  // Three of five, by swapping one of Alex's for a fifth Sam sighting. Keeping
  // the total the same means the only thing that changed is the share.
  const belowBar = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Alex"),
    supplies("s5", 36, "Sam"),
    supplies("s6", 43, "Sam"),
    supplies("s7", 50, "Sam"),
  ];

  assert.ok(4 / 5 >= DRIFT_NOTICING_SHARE);
  assert.ok(3 / 5 < DRIFT_NOTICING_SHARE);
  assert.ok(
    drift(aboveBar).observations.some((o) => sameResponsibility(o.label, "Household supplies")),
    "four fifths is one-sided enough to name",
  );
  assert.equal(
    drift(belowBar).observations.length,
    0,
    "three fifths is not yet a pattern",
  );
});

test("one-sided noticing from a solo household is never drift", () => {
  // A person living alone is not imbalanced, and telling them they are would be
  // the product inventing a second person to feel guilty toward.
  const items = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Alex"),
    supplies("s3", 15, "Alex"),
  ];

  assert.deepEqual(drift(items, [], { members: ALONE }).observations, []);
  // And with membership omitted entirely, which is how an unguarded caller
  // would reach it.
  assert.deepEqual(detectDrift(items, [], { now: NOW }).observations, []);
});

test("a drift sentence states only what is true about the record", () => {
  const sentence = describeDrift({
    label: "Household supplies",
    noticedMostlyBy: { name: "Alex" },
    sightings: 4,
    weeksSeen: 4,
  });

  assert.match(sentence, /Household supplies/);
  assert.match(sentence, /4 times/);
  assert.match(sentence, /4 weeks/);
  assert.match(sentence, /Alex/);
  // The load-bearing half: it says nobody has claimed it, which is the thing
  // the household can actually act on.
  assert.match(sentence, /Nobody has said who has it\./);

  // Nothing that reads as a verdict about a person or a relationship. These are
  // the words that turn an observation into an accusation.
  assert.doesNotMatch(
    sentence,
    /lazy|hard-?working|too much|not pulling|free.?load|should be doing|needs to|fair|unfair|balance/i,
    "an observation must not read as a judgement",
  );
  assert.doesNotMatch(
    sentence,
    /transfer|assign|hand over|switch|give (?:it |him |her )?to/i,
    "an observation must not tell the household what to do",
  );
});

test("drift never produces a per-person score", () => {
  const items = [
    supplies("s1", 1, "Alex"),
    supplies("s2", 8, "Alex"),
    supplies("s3", 15, "Alex"),
    { ...noticedBy("e", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(2) },
    { ...noticedBy("f", "u-sam"), text: "School form to sign", created_at: daysAgoLocal(9) },
  ];

  const { observations } = drift(items);
  assert.ok(observations.length > 0, "this fixture is meant to produce an observation");

  for (const observation of observations) {
    assert.equal(
      typeof observation.noticedCount,
      "number",
      "a count is checkable; a percentage is not",
    );
    assert.doesNotMatch(describeDrift(observation), /%|\d+\s*(?:percent|per cent)|\d+\s*\/\s*\d+/i);
  }
});

test("nothing in this module can move a responsibility between people", async () => {
  // The guarantee is structural: every exported function takes items and the
  // household's own carries. There is no setter, no transfer, and no parameter
  // anywhere in this module that names a member to charge with something.
  assert.equal(typeof detectDrift, "function");
  assert.equal(typeof buildResponsibilities, "function");
  assert.equal(typeof withResponsibilityCarries, "function");
  assert.equal(typeof describeDrift, "function");

  const { readFileSync } = await import("node:fs");
  const source = readFileSync("src/lib/responsibilities.mjs", "utf8");
  assert.doesNotMatch(
    source,
    /export function (set|assign|transfer|give|take)Responsibility/,
    "this module may observe and describe, never assign",
  );
});
