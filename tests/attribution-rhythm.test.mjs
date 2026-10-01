import test from "node:test";
import assert from "node:assert/strict";

import {
  ATTRIBUTION_MIN_PER_PERSON,
  RESOLUTION_SCOPES,
  SCOPE_LABELS,
  attributionEvidence,
  createDoerResolver,
  describeAttribution,
  isResolutionScope,
  resolveDoer,
} from "../src/lib/attribution.mjs";
import {
  RHYTHM_MATCH_THRESHOLD,
  buildRhythms,
  indexRhythms,
  representativeLabel,
  rhythmIdFor,
  weekKeyOf,
} from "../src/lib/rhythm.mjs";

/**
 * The whole point of this file: the board stores who NOTICED a thing and who
 * MARKED IT DONE. It does not store who did the work. Anything that lets a
 * doer be inferred from the marker, or that lets a "carrying" claim be made
 * without the household having actually said so, is a bug.
 */

const ALEX = { user_id: "u-alex", display_name: "Alex" };
const SAM = { user_id: "u-sam", display_name: "Sam" };

function item(over = {}) {
  return {
    id: over.id ?? "i1",
    household_id: "h1",
    text: over.text ?? "chase the school form",
    noticed_by: over.noticed_by ?? "Alex",
    created_by: over.created_by ?? "u-alex",
    created_at: over.created_at ?? "2026-08-20T10:00:00.000Z",
    resolved: over.resolved ?? true,
    resolved_by: over.resolved_by ?? "Alex",
    resolved_by_user_id: over.resolved_by_user_id ?? "u-alex",
    resolved_at: over.resolved_at ?? "2026-08-21T10:00:00.000Z",
    ...(over.resolution_scope ? { resolution_scope: over.resolution_scope } : {}),
  };
}

test("who marked something done is never taken as who did it", () => {
  // Alex marked this done. Nothing says Alex did it. That must be "unknown",
  // not a silent inference from the marker.
  const doer = resolveDoer(item({ resolved_by_user_id: "u-alex" }), {
    markerUserId: "u-alex",
    partnerUserId: "u-sam",
    markerName: "Alex",
    partnerName: "Sam",
  });

  assert.equal(doer.source, "marker-only");
  assert.equal(doer.doerUserId, null);
  assert.equal(doer.single, false);
});

test("'me' and 'partner' resolve relative to whoever marked it done", () => {
  const people = {
    markerUserId: "u-alex",
    partnerUserId: "u-sam",
    markerName: "Alex",
    partnerName: "Sam",
  };

  const me = resolveDoer(item({ resolution_scope: "me" }), people);
  assert.equal(me.doerUserId, "u-alex");
  assert.equal(me.single, true);
  assert.equal(me.source, "attributed");

  // Sam marked it done, so "me" means Sam. The answer must not depend on
  // whose device recorded it.
  const partner = resolveDoer(
    item({ resolution_scope: "me", resolved_by_user_id: "u-sam" }),
    { markerUserId: "u-sam", partnerUserId: "u-alex", markerName: "Sam", partnerName: "Alex" },
  );
  assert.equal(partner.doerUserId, "u-sam");

  const other = resolveDoer(item({ resolution_scope: "partner" }), people);
  assert.equal(other.doerUserId, "u-sam");
});

test("'together' and 'not sure' have no single doer, and that is not missing data", () => {
  const people = {
    markerUserId: "u-alex",
    partnerUserId: "u-sam",
    markerName: "Alex",
    partnerName: "Sam",
  };
  for (const scope of ["together", "unsure"]) {
    const doer = resolveDoer(item({ resolution_scope: scope }), people);
    assert.equal(doer.scope, scope);
    assert.equal(doer.single, false);
    assert.equal(doer.doerUserId, null);
    assert.equal(doer.source, "shared");
  }
});

test("an unrecognised or absent scope is simply not an answer", () => {
  const people = { markerUserId: "u-alex", partnerUserId: "u-sam" };
  for (const bad of ["Sam", "", null, 42, undefined, "ME"]) {
    assert.equal(isResolutionScope(bad), false);
    const doer = resolveDoer({ resolved: true, resolution_scope: bad }, people);
    assert.equal(doer.scope, null);
    assert.equal(doer.doerUserId, null);
  }
});

test("the four answers are exactly the four offered, and each is labelled", () => {
  assert.deepEqual(RESOLUTION_SCOPES, ["me", "partner", "together", "unsure"]);
  for (const scope of RESOLUTION_SCOPES) {
    assert.equal(typeof SCOPE_LABELS[scope], "string");
    assert.ok(SCOPE_LABELS[scope].length > 0);
  }
  // No scope may imply someone is to blame or behind.
  assert.ok(!/fault|blame|late|bad/i.test(Object.values(SCOPE_LABELS).join(" ")));
});

test("a doer is only ever counted when the household actually said so", () => {
  const resolve = createDoerResolver([ALEX, SAM]);
  const evidence = attributionEvidence(
    [
      // Five marked done, none attributed. Nothing about who did any of them
      // is known, so no person may be named.
      item({ id: "a", resolved_by_user_id: "u-alex" }),
      item({ id: "b", resolved_by_user_id: "u-alex" }),
      item({ id: "c", resolved_by_user_id: "u-alex" }),
      item({ id: "d", resolved_by_user_id: "u-alex" }),
      item({ id: "e", resolved_by_user_id: "u-alex" }),
    ],
    resolve,
  );

  assert.equal(evidence.markedDoneCount, 5);
  assert.equal(evidence.attributedCount, 0);
  assert.deepEqual(evidence.byPerson, []);
  assert.equal(evidence.canComparePeople, false);
  assert.equal(describeAttribution(evidence), null);
});

test("open items are never counted as evidence of who did anything", () => {
  const resolve = createDoerResolver([ALEX, SAM]);
  const evidence = attributionEvidence(
    [
      item({ id: "a", resolved: false, resolution_scope: "me" }),
      item({ id: "b", resolved: false, resolution_scope: "partner" }),
    ],
    resolve,
  );
  assert.equal(evidence.markedDoneCount, 0);
  assert.equal(evidence.attributedCount, 0);
  assert.equal(evidence.canComparePeople, false);
});

test("comparing people requires real evidence from each of them", () => {
  const resolve = createDoerResolver([ALEX, SAM]);
  const n = (count, marker, scope) =>
    Array.from({ length: count }, (_, i) =>
      item({
        id: `${marker}-${scope}-${i}`,
        resolution_scope: scope,
        resolved_by_user_id: marker,
      }),
    );

  // Plenty for Alex, nothing for Sam: still not comparable. A one-sided
  // comparison is exactly the blame claim the product refuses to make.
  const oneSided = attributionEvidence(n(10, "u-alex", "me"), resolve);
  assert.equal(oneSided.byPerson.length, 1);
  assert.equal(oneSided.canComparePeople, false);
  assert.equal(describeAttribution(oneSided), null);

  // One short of the gate for Sam.
  const short = attributionEvidence(
    [...n(5, "u-alex", "me"), ...n(ATTRIBUTION_MIN_PER_PERSON - 1, "u-sam", "me")],
    resolve,
  );
  assert.equal(short.canComparePeople, false);

  // At the gate for both.
  const enough = attributionEvidence(
    [...n(5, "u-alex", "me"), ...n(ATTRIBUTION_MIN_PER_PERSON, "u-sam", "me")],
    resolve,
  );
  assert.equal(enough.canComparePeople, true);
  assert.equal(enough.byPerson.length, 2);
  assert.ok(enough.byPerson.every((person) => person.enough));
  assert.match(describeAttribution(enough), /Alex is named on 5 items/);
});

test("'together' and 'not sure' never inflate a person's count", () => {
  const resolve = createDoerResolver([ALEX, SAM]);
  const filler = Array.from({ length: 12 }, (_, i) =>
    item({ id: `shared-${i}`, resolution_scope: "together" }),
  );
  const alex = Array.from({ length: 5 }, (_, i) =>
    item({ id: `alex-${i}`, resolution_scope: "me", resolved_by_user_id: "u-alex" }),
  );

  const evidence = attributionEvidence([...filler, ...alex], resolve);
  assert.equal(evidence.sharedCount, 12);
  assert.equal(evidence.attributedCount, 5);
  assert.equal(evidence.byPerson.length, 1);
  assert.equal(evidence.byPerson[0].count, 5);
  assert.equal(evidence.canComparePeople, false);
});

test("same-name partners stay separate people in attribution", () => {
  // Both display names are "Alex". Only the stable user ids differ, so
  // attribution must key on those and never on the name.
  const resolve = createDoerResolver([
    { user_id: "u-1", display_name: "Alex" },
    { user_id: "u-2", display_name: "Alex" },
  ]);
  const evidence = attributionEvidence(
    [
      ...Array.from({ length: 4 }, (_, i) =>
        item({ id: `one-${i}`, resolution_scope: "me", resolved_by_user_id: "u-1" }),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        item({ id: `two-${i}`, resolution_scope: "me", resolved_by_user_id: "u-2" }),
      ),
    ],
    resolve,
  );

  assert.equal(evidence.byPerson.length, 2, "two distinct people, not one merged entry");
  assert.equal(evidence.canComparePeople, true);
  // Even split: must read as even rather than crowning one of them.
  assert.match(describeAttribution(evidence), /it has been even: 4 items each/);
});

test("attribution results do not depend on the order items arrive in", () => {
  const resolve = createDoerResolver([ALEX, SAM]);
  const items = [
    ...Array.from({ length: 4 }, (_, i) =>
      item({ id: `a-${i}`, resolution_scope: "me", resolved_by_user_id: "u-alex" }),
    ),
    ...Array.from({ length: 4 }, (_, i) =>
      item({ id: `b-${i}`, resolution_scope: "me", resolved_by_user_id: "u-sam" }),
    ),
  ];

  const forward = attributionEvidence(items, resolve);
  const reversed = attributionEvidence([...items].reverse(), resolve);
  assert.deepEqual(forward, reversed);
});

// ---------------------------------------------------------------- rhythms ---

const NOW = new Date("2026-08-26T12:00:00.000Z");
const daysAgo = (d) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const rhythmItem = (text, d, over = {}) => ({
  id: `${text}-${d}`,
  household_id: "h1",
  text,
  noticed_by: "Alex",
  created_by: "u-alex",
  created_at: daysAgo(d),
  resolved: false,
  resolved_at: null,
  resolved_by: null,
  resolved_by_user_id: null,
  ...over,
});

test("the rhythm engine groups by topic and reports honest counts", () => {
  const rhythms = buildRhythms(
    [
      rhythmItem("Check school requirements", 3),
      rhythmItem("School requirements", 10),
      rhythmItem("Check school requirements for next week", 17),
      rhythmItem("Book a dentist appointment", 2),
    ],
    { now: NOW },
  );

  // One rhythm, not two: the dentist appointment was captured once and so is
  // not a rhythm. Counting single mentions is how a product invents
  // "recurring" work nobody has seen twice.
  assert.equal(rhythms.length, 1);

  const school = rhythms[0];
  assert.equal(school.occurrences, 3);
  assert.equal(school.items.length, 3);
  assert.equal(school.weeksSeen, 3, "three separate weeks, not three captures");
  assert.equal(school.stillOpen, 3, "stillOpen is a count of open captures");
  assert.equal(school.markedResolved, 0);
  assert.equal(school.reopenedAfterDone, 0);

  // The rhythm is labelled by the most recent wording the household used.
  assert.equal(school.label, "Check school requirements");
});

test("a rhythm's scores are always finite numbers", () => {
  // A tuple-destructuring slip once made every rhythm report NaN for
  // weekdayFocus and confidence, which rendered as the string "NaN" rather
  // than throwing. These assertions are the regression guard.
  const rhythms = buildRhythms(
    [
      rhythmItem("Check school requirements", 3),
      rhythmItem("School requirements", 10),
      rhythmItem("Check school requirements for next week", 17),
    ],
    { now: NOW },
  );

  const school = rhythms[0];
  assert.equal(school.typicalWeekday, 0, "a number, not the [day, count] tuple");
  assert.equal(school.typicalWeekdayName, "Sunday");
  assert.equal(school.weekdayFocus, 1, "all three captures fell on a Sunday");
  assert.ok(Number.isFinite(school.confidence));
  assert.ok(school.confidence > 0 && school.confidence <= 1);
  assert.equal(school.weekdayFocus, 1);
});

test("a single mention is never a rhythm", () => {
  const rhythms = buildRhythms(
    [rhythmItem("One-off thing", 1), rhythmItem("Something else entirely", 4)],
    { now: NOW },
  );
  for (const rhythm of rhythms) {
    assert.ok(
      rhythm.occurrences >= 2,
      `"${rhythm.label}" grouped a single capture`,
    );
  }
});

test("grouping is identical whatever order the captures arrive in", () => {
  const items = [
    rhythmItem("Check school requirements", 3),
    rhythmItem("School requirements", 10),
    rhythmItem("Check school requirements for next week", 17),
    rhythmItem("Plan the meals", 5),
    rhythmItem("Meal planning Sunday", 12),
  ];

  const forward = buildRhythms(items, { now: NOW });
  const shuffled = buildRhythms([...items].reverse(), { now: NOW });

  assert.equal(forward.length, shuffled.length);
  assert.deepEqual(
    forward.map((r) => [r.label, r.occurrences, r.id]),
    shuffled.map((r) => [r.label, r.occurrences, r.id]),
    "input order must not change grouping, labels or ids",
  );
});

test("pending, future-dated and undated captures never become evidence", () => {
  const rhythms = buildRhythms(
    [
      rhythmItem("Check school requirements", 3),
      rhythmItem("School requirements", 10),
      rhythmItem("Check school requirements for next week", 17),
      rhythmItem("School requirements pending", 2, { pending: true }),
      rhythmItem("School requirements later", -4),
      { ...rhythmItem("School requirements broken", 1), created_at: "not-a-date" },
    ],
    { now: NOW },
  );

  const school = rhythms.find((r) => r.label.includes("school requirements"));
  assert.equal(school.occurrences, 3, "only the three real, confirmed captures");
  assert.ok(
    !rhythms.some((r) => r.items.some((i) => i.pending)),
    "a pending capture must never enter a rhythm",
  );
  assert.ok(
    !rhythms.some((r) => r.items.some((i) => new Date(i.created_at) > NOW)),
    "a future capture must never enter a rhythm",
  );
});

test("a rhythm keeps its identity when the household rephrases it", () => {
  // The id is what links a rhythm across reloads and exports, so it must
  // survive re-ordering and re-phrasing of the same responsibility. The
  // label is allowed to change with the latest wording; the id is not.
  const first = buildRhythms(
    [
      rhythmItem("Check school requirements", 3),
      rhythmItem("School requirements", 10),
      rhythmItem("Check school requirements for next week", 17),
    ],
    { now: NOW },
  )[0];
  const rephrased = buildRhythms(
    [
      rhythmItem("School requirements", 3),
      rhythmItem("Check school requirements for next week", 10),
      rhythmItem("Check school requirements", 17),
    ],
    { now: NOW },
  )[0];

  assert.equal(first.id, rephrased.id);
  assert.equal(first.occurrences, rephrased.occurrences);
  // And the id is derived from stable topic words, not from wording order.
  assert.equal(rhythmIdFor("School requirements"), "school-requirement");
});

test("a rhythm labelled by frequency only never surfaces a stale phrase", () => {
  // Every phrase appears once, so only recency can break the tie. Without
  // that rule the rhythm can be named after a one-off ("exam week").
  const label = representativeLabel([
    { text: "Plan meals for exam week", created_at: daysAgo(40) },
    { text: "Meal plan for the holiday week", created_at: daysAgo(30) },
    { text: "Plan meals for the week", created_at: daysAgo(2) },
  ]);
  assert.equal(label, "Plan meals for the week");
});

test("a more frequent phrase still outranks a more recent one", () => {
  const label = representativeLabel([
    { text: "Chase the school form", created_at: daysAgo(2) },
    { text: "Chase the school form", created_at: daysAgo(9) },
    { text: "School paperwork tidy-up", created_at: daysAgo(1) },
  ]);
  assert.equal(label, "Chase the school form");
});

test("captures can be looked up by their own id without re-grouping", () => {
  const captures = [
    rhythmItem("Check school requirements", 3),
    rhythmItem("School requirements", 10),
    rhythmItem("Check school requirements for next week", 17),
    rhythmItem("Book a dentist appointment", 2),
  ];
  const rhythms = buildRhythms(captures, { now: NOW });
  const index = indexRhythms(captures, { now: NOW });

  // Compared by id, not by reference: indexRhythms re-runs the grouping, so
  // the rhythm it returns is an equal value rather than the same object. That
  // is fine, and is what a lookup API should promise.
  const school = rhythms[0];
  for (const capture of school.items) {
    assert.equal(index.get(capture.id)?.id, school.id);
    assert.equal(index.get(capture.id)?.occurrences, school.occurrences);
  }

  // A capture that never became part of a rhythm is deliberately absent: the
  // index answers "which rhythm is this?", and the honest answer for a
  // one-off is "none".
  assert.equal(index.has("Book a dentist appointment-2"), false);
  assert.equal(index.size, 3);
});

test("a rhythm that was closed and then re-noticed says so", () => {
  const rhythms = buildRhythms(
    [
      rhythmItem("Chase the pharmacy repeat prescription", 30, {
        resolved: true,
        resolved_at: daysAgo(28),
        resolved_by: "Sam",
        resolved_by_user_id: "u-sam",
      }),
      rhythmItem("Chase the pharmacy repeat prescription", 2),
    ],
    { now: NOW },
  );

  assert.equal(rhythms.length, 1);
  assert.equal(rhythms[0].occurrences, 2);
  assert.equal(rhythms[0].reopenedAfterDone, 1, "closed, then written down again");
  assert.equal(rhythms[0].stillOpen, 1, "the latest capture is open again");
  assert.equal(rhythms[0].markedResolved, 1, "but the earlier one was marked done");
});

test("recurrence is counted in weeks, not raw captures", () => {
  // Three captures in ONE week is not three weeks of recurrence. The engine
  // reports both numbers separately so no surface confuses them.
  const rhythms = buildRhythms(
    [
      rhythmItem("Check school requirements", 1),
      rhythmItem("School requirements", 2),
      rhythmItem("Check school requirements for next week", 3),
    ],
    { now: NOW },
  );
  const school = rhythms[0];
  assert.equal(school.occurrences, 3);
  assert.equal(school.weeksSeen, 1);
  assert.ok(school.weeksSeen < school.occurrences);

  const acrossWeeks = buildRhythms(
    [
      rhythmItem("Check school requirements", 1),
      rhythmItem("School requirements", 8),
      rhythmItem("Check school requirements for next week", 16),
    ],
    { now: NOW },
  )[0];
  assert.equal(acrossWeeks.weeksSeen, 3);
});

test("who is named on a rhythm is who captured it, and the engine says so", () => {
  const rhythms = buildRhythms(
    [
      rhythmItem("Check school requirements", 3, { noticed_by: "Alex", created_by: "u-alex" }),
      rhythmItem("School requirements", 10, { noticed_by: "Sam", created_by: "u-sam" }),
      rhythmItem("Check school requirements for next week", 17, {
        noticed_by: "Sam",
        created_by: "u-sam",
      }),
    ],
    { now: NOW },
  );

  const school = rhythms[0];
  const total = school.noticedBy.reduce((sum, person) => sum + person.count, 0);
  assert.equal(total, school.occurrences, "every capture is attributed to exactly one person");
  // And there is no field on the rhythm that claims who did the work.
  assert.equal(school.doneBy ?? undefined, undefined);
});

test("week keys follow one boundary rule and do not move with the runner's timezone", () => {
  // Fixtures are built from LOCAL components on purpose. weekKeyOf is defined
  // on local calendar days, so a UTC-clock fixture would silently shift by a
  // day on a machine whose offset is ahead of UTC — which is exactly the kind
  // of test that passes locally and fails in CI.
  const local = (year, month, day, hour = 12, minute = 0) =>
    new Date(year, month - 1, day, hour, minute, 0, 0);

  const sunday = weekKeyOf(local(2026, 8, 23));
  const monday = weekKeyOf(local(2026, 8, 24));
  const followingSaturday = weekKeyOf(local(2026, 8, 29));
  const nextSunday = weekKeyOf(local(2026, 8, 30));

  assert.equal(sunday, "2026-08-23");
  assert.equal(monday, "2026-08-23", "the Monday belongs to the Sunday that started it");
  assert.equal(followingSaturday, "2026-08-23", "a week runs Sunday to Saturday");
  assert.equal(nextSunday, "2026-08-30", "the next Sunday starts a new week");
  assert.notEqual(sunday, nextSunday);

  // Time of day within the same local day can never split a week.
  assert.equal(weekKeyOf(local(2026, 8, 26, 0, 0)), weekKeyOf(local(2026, 8, 26, 23, 59)));
  assert.equal(weekKeyOf(local(2026, 8, 30, 0, 0)), weekKeyOf(local(2026, 8, 30, 23, 59)));
});

test("the engine degrades to silence rather than to a shaky rhythm", () => {
  assert.deepEqual(buildRhythms([], { now: NOW }), []);
  assert.deepEqual(buildRhythms(null, { now: NOW }), []);
  assert.deepEqual(buildRhythms(undefined, { now: NOW }), []);
  assert.deepEqual(buildRhythms([{ text: "" }], { now: NOW }), []);
  assert.ok(RHYTHM_MATCH_THRESHOLD > 0.5, "the threshold stays conservative");
});
