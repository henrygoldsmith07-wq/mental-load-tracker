import test from "node:test";
import assert from "node:assert/strict";
import {
  balanceFromShares,
  buildMonthlyReview,
  makeAwarenessQuestion,
} from "../src/lib/patterns.mjs";

const now = new Date("2026-09-22T12:00:00Z");
const iso = (daysAgo) =>
  new Date(now.getTime() - daysAgo * 86_400_000).toISOString();

function capture(overrides = {}) {
  return {
    id: Math.random().toString(36),
    household_id: "h",
    text: "School form needs signing",
    created_at: iso(2),
    created_by: "user-a",
    noticed_by: "Alex",
    noticed_by_color: "#111111",
    resolved: false,
    resolved_at: null,
    resolved_by: null,
    resolved_by_user_id: null,
    ...overrides,
  };
}

test("monthly themes keep same-name members separate by user id", () => {
  const review = buildMonthlyReview(
    [
      capture({ id: "a1", created_by: "user-a" }),
      capture({ id: "a2", created_by: "user-a", created_at: iso(3) }),
      capture({
        id: "b1",
        created_by: "user-b",
        noticed_by: "Alex",
        noticed_by_color: "#222222",
        created_at: iso(4),
      }),
    ],
    now,
  );

  const school = review.themes.find((theme) => theme.id === "school");
  assert.equal(school.people.length, 2);
  assert.deepEqual(
    school.people.map((person) => person.key).sort(),
    ["user:user-a", "user:user-b"],
  );
});

test("same-name cross-user resolution is still a hand-off", () => {
  const review = buildMonthlyReview(
    [
      capture({
        id: "handoff-1",
        created_by: "user-a",
        resolved: true,
        resolved_at: iso(1),
        resolved_by: "Alex",
        resolved_by_user_id: "user-b",
      }),
      capture({
        id: "handoff-2",
        created_by: "user-b",
        noticed_by: "Alex",
        noticed_by_color: "#222222",
        created_at: iso(3),
        resolved: true,
        resolved_at: iso(2),
        resolved_by: "Alex",
        resolved_by_user_id: "user-a",
      }),
    ],
    now,
  );

  const school = review.themes.find((theme) => theme.id === "school");
  assert.equal(school.handoffs, 2);
  assert.equal(review.insights.find((insight) => insight.kind === "handoff")?.kind, "handoff");
});

test("awareness questions exclude only the reviewer id when names match", () => {
  const review = {
    recurringOpen: [
      {
        text: "School forms",
        occurrences: 4,
        noticedBy: [["Alex", 1, "user-a", "user:user-a"], ["Alex", 3, "user-b", "user:user-b"]],
      },
      {
        text: "Bins",
        occurrences: 3,
        noticedBy: [["Alex", 1, "user-a", "user:user-a"], ["Alex", 2, "user-b", "user:user-b"]],
      },
      {
        text: "Shopping list",
        occurrences: 2,
        noticedBy: [["Alex", 1, "user-a", "user:user-a"], ["Alex", 1, "user-b", "user:user-b"]],
      },
    ],
    themes: [],
  };

  const question = makeAwarenessQuestion(review, "Alex", "user-a");
  assert.equal(question?.type, "recurring-partner");
  assert.equal(question?.correctId, "School forms");
});


test("balance treats an even three-person split as fully shared", () => {
  assert.equal(balanceFromShares(1 / 3, 3), 1);
  assert.equal(balanceFromShares(1 / 2, 2), 1);
  assert.equal(balanceFromShares(1, 3), 0);
});
