import test from "node:test";
import assert from "node:assert/strict";
import { buildWeeklyPersonStats } from "../src/lib/personStats.mjs";

const now = new Date("2026-09-22T12:00:00Z");

function item(overrides = {}) {
  return {
    created_by: "user-a",
    created_at: "2026-09-22T09:00:00Z",
    noticed_by: "Alex",
    noticed_by_color: "#111111",
    resolved: false,
    resolved_at: null,
    resolved_by: null,
    resolved_by_user_id: null,
    ...overrides,
  };
}

test("same-name household members remain separate people", () => {
  const stats = buildWeeklyPersonStats([
    item({ created_by: "user-a", noticed_by: "Alex", noticed_by_color: "#111111" }),
    item({
      created_by: "user-b",
      noticed_by: "Alex",
      noticed_by_color: "#222222",
      created_at: "2026-09-22T10:00:00Z",
      resolved: true,
      resolved_at: "2026-09-22T11:00:00Z",
      resolved_by: "Alex",
      resolved_by_user_id: "user-b",
    }),
  ], now);

  assert.equal(stats.length, 2);
  assert.deepEqual(stats.map((row) => row.key), ["user:user-a", "user:user-b"]);
  assert.deepEqual(stats.map((row) => row.noticed), [1, 1]);
  assert.deepEqual(stats.map((row) => row.resolved), [0, 1]);
});

test("a resolver uses their own known colour, not the notifier's", () => {
  const stats = buildWeeklyPersonStats([
    item({
      created_by: "user-b",
      noticed_by: "Sam",
      noticed_by_color: "#abcdef",
      created_at: "2026-09-21T08:00:00Z",
    }),
    item({
      created_by: "user-a",
      noticed_by: "Alex",
      noticed_by_color: "#123456",
      resolved: true,
      resolved_at: "2026-09-22T11:00:00Z",
      resolved_by: "Sam",
      resolved_by_user_id: "user-b",
    }),
  ], now);

  const sam = stats.find((row) => row.userId === "user-b");
  assert.equal(sam?.color, "#abcdef");
  assert.equal(sam?.resolved, 1);
});

test("latest known display identity wins for a stable user id", () => {
  const stats = buildWeeklyPersonStats([
    item({
      created_by: "user-a",
      noticed_by: "Alex",
      noticed_by_color: "#111111",
      created_at: "2026-09-21T09:00:00Z",
    }),
    item({
      created_by: "user-a",
      noticed_by: "Alexandra",
      noticed_by_color: "#333333",
      created_at: "2026-09-22T10:00:00Z",
    }),
  ], now);

  assert.equal(stats.length, 1);
  assert.equal(stats[0].name, "Alexandra");
  assert.equal(stats[0].color, "#333333");
  assert.equal(stats[0].noticed, 2);
});
