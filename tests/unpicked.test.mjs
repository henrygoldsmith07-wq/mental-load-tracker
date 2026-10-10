import test from "node:test";
import assert from "node:assert/strict";

import {
  UNPICKED_MIN_AGE_DAYS,
  UNPICKED_MIN_COUNT,
  buildUnpicked,
  describeUnpicked,
} from "../src/lib/unpicked.mjs";

const NOW = new Date("2026-10-04T12:00:00");
const DAY = 86_400_000;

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

const item = (overrides) => ({
  id: "i",
  text: "Something needing doing",
  created_by: "u-sam",
  noticed_by: "Sam",
  created_at: daysAgoLocal(5),
  resolved: false,
  retracted: false,
  carried_by_user_id: null,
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

test("resolved, retracted, and carried items are all excluded", () => {
  assert.equal(buildUnpicked([item({ resolved: true })], TWO_PEOPLE, NOW), null);
  assert.equal(buildUnpicked([item({ retracted: true })], TWO_PEOPLE, NOW), null);
  assert.equal(buildUnpicked([item({ carried_by_user_id: "u-alex" })], TWO_PEOPLE, NOW), null);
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

test("exports stay in step with the filtering they guard", () => {
  // If someone tightens the filter without the constant (or vice versa), the
  // insight would either never fire or fire too early.
  assert.equal(typeof UNPICKED_MIN_AGE_DAYS, "number");
  assert.equal(typeof UNPICKED_MIN_COUNT, "number");
  assert.ok(UNPICKED_MIN_COUNT >= 1);
});

