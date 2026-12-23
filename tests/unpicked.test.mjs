import test from "node:test";
import assert from "node:assert/strict";

import {
  UNPICKED_MIN_AGE_DAYS,
  UNPICKED_MIN_COUNT,
  buildUnpicked,
  describeUnpicked,
} from "../src/lib/unpicked.mjs";

const NOW = new Date("2026-10-04T12:00:00");

function daysAgoLocal(days) {
  const date = new Date(NOW);
  date.setDate(date.getDate() - days);
  date.setHours(12, 0, 0, 0);
  return date.toISOString();
}

const TWO_PEOPLE = [
  { user_id: "u-alex", display_name: "Alex" },
  { user_id: "u-sam", display_name: "Sam" },
];
const ALONE = [{ user_id: "u-alex", display_name: "Alex" }];

// Mirrors `src/lib/types.ts`. The column names matter: an earlier version of
// this fixture carried `retracted: false`, which is not a field on Item at all
// (the real one is `retracted_at`), so the "retracted items are excluded" test
// passed against a field the module never read. Both here.
const item = (overrides) => ({
  id: "i",
  household_id: "h1",
  text: "Something needing doing",
  noticed_by: "Sam",
  created_by: "u-sam",
  created_at: daysAgoLocal(5),
  resolved: false,
  resolved_by: null,
  resolved_by_user_id: null,
  resolved_at: null,
  resolution_scope: null,
  carried_by_user_id: null,
  carried_at: null,
  retracted_at: null,
  retracted_by_user_id: null,
  ...overrides,
});

test("a solo household never gets the insight — it would just be a to-do list", () => {
  assert.equal(buildUnpicked([item({})], ALONE, NOW), null);
});

test("nothing on the board means nothing to say", () => {
  assert.equal(buildUnpicked([], TWO_PEOPLE, NOW), null);
  assert.equal(describeUnpicked(buildUnpicked([], TWO_PEOPLE, NOW)), null);
});

test("an old, open, uncarried item is picked up by the insight", () => {
  const result = buildUnpicked([item({})], TWO_PEOPLE, NOW);
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, "i");
});

test("items inside the grace period are not yet worth mentioning", () => {
  const fresh = item({ created_at: daysAgoLocal(UNPICKED_MIN_AGE_DAYS - 1) });
  assert.equal(buildUnpicked([fresh], TWO_PEOPLE, NOW), null);
  // Exactly at the boundary it counts: the grace period is inclusive.
  const boundary = item({ created_at: daysAgoLocal(UNPICKED_MIN_AGE_DAYS) });
  assert.equal(buildUnpicked([boundary], TWO_PEOPLE, NOW)?.total, 1);
});

test("resolved, retracted, pending, and carried items are all excluded", () => {
  assert.equal(buildUnpicked([item({ resolved: true })], TWO_PEOPLE, NOW), null);

  // Withdrawn: the capturer said it "wasn't right". The row is kept on the
  // server, so this is the module refusing it on its own contract rather than
  // relying on `Board` having filtered upstream.
  const retracted = item({ id: "r", retracted_at: daysAgoLocal(1) });
  assert.equal(buildUnpicked([retracted], TWO_PEOPLE, NOW), null);

  // Pending: still queued locally, not yet a fact about the household.
  const pending = item({ id: "p", pending: true });
  assert.equal(buildUnpicked([pending], TWO_PEOPLE, NOW), null);

  assert.equal(buildUnpicked([item({ carried_by_user_id: "u-alex" })], TWO_PEOPLE, NOW), null);
});

test("a claimed standing responsibility covers the open rows underneath it", () => {
  // The same rule `openLooseEnds` applies: a household that has said
  // "household supplies are mine" must not be told this week's supply run is
  // sitting there with nobody on it. Before this, the feed and the review
  // counted the row as held while this panel counted it as unpicked.
  const supplies = item({ id: "s1", text: "Household supplies run", created_by: "u-sam" });
  const carries = [{ label: "Household supplies run", carried_by_user_id: "u-alex" }];

  assert.equal(buildUnpicked([supplies], TWO_PEOPLE, NOW)?.total, 1, "unpicked without the carry");
  assert.equal(buildUnpicked([supplies], TWO_PEOPLE, NOW, carries), null);
});

test("a standing carry for one responsibility leaves unrelated rows unpicked", () => {
  // The guard against overreach: a carry must not hide the whole open pile.
  const supplies = item({ id: "s1", text: "Household supplies run", created_by: "u-sam" });
  const other = item({ id: "o1", text: "Something nobody agreed on", created_by: "u-sam" });
  const result = buildUnpicked([supplies, other], TWO_PEOPLE, NOW, [
    { label: "Household supplies run", carried_by_user_id: "u-alex" },
  ]);
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, "o1");
  assert.equal(result.concentration?.userId, "u-sam");
});

test("standing carries match through the shared responsibility matcher", () => {
  // "Grocery shopping" and "Groceries" are one responsibility to the rhythm
  // engine; comparing strings directly would split them and let the panel
  // contradict the feed about the same standing thing.
  const groceries = item({ id: "g1", text: "Groceries", created_by: "u-sam" });
  const result = buildUnpicked([groceries], TWO_PEOPLE, NOW, [
    { label: "Grocery shopping", carried_by_user_id: "u-alex" },
  ]);
  assert.equal(result, null);
});

test("a row annotated with a standing carry is excluded even without the carries list", () => {
  // Callers that pass `withResponsibilityCarries` output get the same answer
  // as callers that pass raw rows plus carries.
  const annotated = item({
    id: "s1",
    text: "Household supplies run",
    responsibility_carried_by: "u-alex",
  });
  assert.equal(buildUnpicked([annotated], TWO_PEOPLE, NOW), null);
});

test("a carry with no carrier does not hide a row", () => {
  // Only a claimed responsibility covers anything; a malformed or released
  // carry must not silence the insight.
  const supplies = item({ id: "s1", text: "Household supplies run" });
  const result = buildUnpicked([supplies], TWO_PEOPLE, NOW, [
    { label: "Household supplies run", carried_by_user_id: "" },
  ]);
  assert.equal(result?.total, 1);
});

test("a retracted item must not inflate another person's count", () => {
  // The version of this that mattered: a single withdrawn row counted on its own
  // and then, worse, could dominate the "concentration" claim.
  const kept = item({ id: "k", created_by: "u-sam", created_at: daysAgoLocal(6) });
  const withdrawn = item({ id: "w", created_by: "u-alex", created_at: daysAgoLocal(7), retracted_at: daysAgoLocal(2) });

  const result = buildUnpicked([kept, withdrawn], TWO_PEOPLE, NOW);
  assert.equal(result.total, 1, "only the live row counts");
  assert.equal(result.items[0].id, "k");
  assert.equal(result.concentration?.userId, "u-sam");
  assert.equal(buildUnpicked([withdrawn], TWO_PEOPLE, NOW), null);
});

test("an item with an unparseable date is ignored rather than throwing", () => {
  assert.equal(buildUnpicked([item({ created_at: "not-a-date" })], TWO_PEOPLE, NOW), null);
});

test("items are ordered oldest first — the longest-waiting thing leads", () => {
  const result = buildUnpicked(
    [
      item({ id: "new", created_at: daysAgoLocal(4) }),
      item({ id: "old", created_at: daysAgoLocal(10) }),
    ],
    TWO_PEOPLE,
    NOW,
  );
  assert.deepEqual(
    result.items.map((i) => i.id),
    ["old", "new"],
  );
});

test("the breakdown is by noticer, counted, and sorted most first", () => {
  const result = buildUnpicked(
    [
      item({ id: "a", created_by: "u-sam", created_at: daysAgoLocal(9) }),
      item({ id: "b", created_by: "u-sam", created_at: daysAgoLocal(8) }),
      item({ id: "c", created_by: "u-alex", created_at: daysAgoLocal(7) }),
    ],
    TWO_PEOPLE,
    NOW,
  );
  assert.equal(result.total, 3);
  assert.deepEqual(
    result.breakdown.map((b) => [b.userId, b.count]),
    [
      ["u-sam", 2],
      ["u-alex", 1],
    ],
  );
  // Names resolve from the roster, not the raw id.
  assert.equal(result.breakdown[0].name, "Sam");
});

test("concentration is claimed only when one person noticed the majority", () => {
  const lopsided = buildUnpicked(
    [
      item({ created_by: "u-sam", created_at: daysAgoLocal(9) }),
      item({ created_by: "u-sam", created_at: daysAgoLocal(8) }),
      item({ created_by: "u-alex", created_at: daysAgoLocal(7) }),
    ],
    TWO_PEOPLE,
    NOW,
  );
  assert.equal(lopsided.concentration?.name, "Sam");

  const even = buildUnpicked(
    [
      item({ created_by: "u-sam", created_at: daysAgoLocal(9) }),
      item({ created_by: "u-alex", created_at: daysAgoLocal(8) }),
    ],
    TWO_PEOPLE,
    NOW,
  );
  assert.equal(even.concentration, null);
});

test("a noticer absent from the roster falls back to the name as captured", () => {
  const result = buildUnpicked(
    [item({ created_by: "u-gone", noticed_by: "ExPartner", created_at: daysAgoLocal(9) })],
    TWO_PEOPLE,
    NOW,
  );
  assert.equal(result.breakdown[0].name, "ExPartner");
});

test("unknown noticers are grouped, not duplicated", () => {
  const result = buildUnpicked(
    [
      item({ id: "a", created_by: null, created_at: daysAgoLocal(9) }),
      item({ id: "b", created_by: null, created_at: daysAgoLocal(8) }),
    ],
    TWO_PEOPLE,
    NOW,
  );
  assert.equal(result.breakdown.length, 1);
  assert.equal(result.breakdown[0].count, 2);
  assert.equal(result.breakdown[0].userId, null);
});

test("the lead sentence is singular and plural correctly", () => {
  const one = describeUnpicked(buildUnpicked([item({})], TWO_PEOPLE, NOW));
  assert.match(one, /^1 thing is sitting/);

  const two = describeUnpicked(
    buildUnpicked(
      [
        item({ id: "a", created_at: daysAgoLocal(9), created_by: "u-sam" }),
        item({ id: "b", created_at: daysAgoLocal(8), created_by: "u-sam" }),
      ],
      TWO_PEOPLE,
      NOW,
    ),
  );
  assert.match(two, /^2 things are sitting/);
  assert.match(two, /They were noticed by Sam/);
});

test("the sentence names the majority noticer only when there is one", () => {
  const even = describeUnpicked(
    buildUnpicked(
      [
        item({ id: "a", created_at: daysAgoLocal(9), created_by: "u-sam" }),
        item({ id: "b", created_at: daysAgoLocal(8), created_by: "u-alex" }),
      ],
      TWO_PEOPLE,
      NOW,
    ),
  );
  assert.doesNotMatch(even, /noticed by/);
});

test("the copy contains no HTML entity — it is rendered as plain text", () => {
  const described = describeUnpicked(buildUnpicked([item({})], TWO_PEOPLE, NOW));
  assert.doesNotMatch(described, /&[a-z]+;/);
});

test("the panel's copy carries no chore-rotation, score or deadline language", () => {
  // The same guard `tests/household-load.test.mjs` applies to redistribution,
  // applied to this panel's own sentence. The naming test in
  // `tests/household-load.test.mjs` (the one that bans Assign/Owner/Due/
  // Schedule/Priority) does not reach this module, so the guard is restated
  // here rather than assumed to be covered.
  const lopsided = buildUnpicked(
    [
      item({ id: "a", created_by: "u-sam", created_at: daysAgoLocal(9) }),
      item({ id: "b", created_by: "u-sam", created_at: daysAgoLocal(8) }),
      item({ id: "c", created_by: "u-alex", created_at: daysAgoLocal(7) }),
    ],
    TWO_PEOPLE,
    NOW,
  );
  const sentence = describeUnpicked(lopsided) ?? "";

  for (const banned of [
    /\bassign\w*/i,
    /\bowner\b/i,
    /\bdue\b/i,
    /\bschedul/i,
    /\bpriority\b/i,
    /\brota\b/i,
    /\bchore\b/i,
    /\bscore\b/i,
    /\bpoints\b/i,
    /\brank/i,
    /\blagg/i,
    /\bshould\b/i,
    /\boverdue\b/i,
  ]) {
    assert.doesNotMatch(sentence, banned);
  }
});

test("the panel never states who did the work — only who noticed it", () => {
  // `noticed_by` / `created_by` mean "wrote it down". This sentence must not
  // slide into claiming anybody actually did anything.
  const result = buildUnpicked(
    [item({ id: "a", created_by: "u-sam", created_at: daysAgoLocal(9) })],
    TWO_PEOPLE,
    NOW,
  );
  const sentence = describeUnpicked(result) ?? "";
  assert.doesNotMatch(sentence, /\bdid\b|\bhandled\b|\btook care of\b/i, sentence);
  assert.match(sentence, /noticed by Sam/i);
});

test("exports stay in step with the filtering they guard", () => {
  // If someone tightens the filter without the constant (or vice versa), the
  // insight would either never fire or fire too early.
  assert.equal(typeof UNPICKED_MIN_AGE_DAYS, "number");
  assert.equal(typeof UNPICKED_MIN_COUNT, "number");
  assert.ok(UNPICKED_MIN_COUNT >= 1);
});

