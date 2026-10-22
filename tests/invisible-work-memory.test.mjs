import test from "node:test";
import assert from "node:assert/strict";

import { hasInvisibleWorkToRecall } from "../src/lib/memory.ts";
import {
  REFERENCE_DATE,
  balancedHousehold,
  repeatingResponsibilitiesHousehold,
  sparseHousehold,
} from "./fixtures/households.mjs";

/**
 * The invisible-work memory, asked the only question that matters to the
 * surface around it: is there anything to ask at all?
 *
 * The answer used to live inside the panel, which meant the review's third
 * step could render its heading over nothing — a hole in the middle of the
 * narrative. The question was moved here so that the panel and the step read
 * one answer, and these are the cases that answer is supposed to give.
 */

const NOW = REFERENCE_DATE;
const ALEX = { userId: "user-alex", name: "Alex" };

test("a thin record has nothing to recall", () => {
  assert.equal(
    hasInvisibleWorkToRecall(sparseHousehold(), ALEX.userId, ALEX.name, NOW),
    false,
    "three captures, none recurring and nobody else marking anything done is nothing to ask about",
  );
});

test("a partner marking something done this week is something to recall", () => {
  assert.equal(
    hasInvisibleWorkToRecall(balancedHousehold(), ALEX.userId, ALEX.name, NOW),
    true,
    "work your partner marked done and you did not write down is exactly what the memory asks about",
  );
});

test("something that keeps coming back is something to recall", () => {
  assert.equal(
    hasInvisibleWorkToRecall(repeatingResponsibilitiesHousehold(), ALEX.userId, ALEX.name, NOW),
    true,
    "a rhythm across several weeks is the other half of the question",
  );
});

test("your own work is not something to recall", () => {
  // The memory asks what came back to mind — what the OTHER person did and you
  // did not write down. Work you marked done yourself is not that, and the
  // answer must not drift into "everything that was finished".
  //
  // Built from LOCAL date components: a UTC string here would land on a
  // different day on a machine ahead of Greenwich and quietly stop being
  // "this week".
  const created = new Date(NOW);
  created.setHours(9, 0, 0, 0);
  created.setDate(created.getDate() - created.getDay());
  const resolvedAt = new Date(created.getTime() + 2 * 3_600_000);

  const rows = [
    {
      id: "fixture-mine",
      household_id: "fixture-household",
      text: "Ran out of milk",
      noticed_by: ALEX.name,
      noticed_by_color: "#6366f1",
      created_by: ALEX.userId,
      created_at: created.toISOString(),
      resolved: true,
      resolved_by: ALEX.name,
      resolved_by_user_id: ALEX.userId,
      resolved_at: resolvedAt.toISOString(),
      resolution_scope: "me",
      client_nonce: null,
      pending: false,
    },
  ];

  assert.equal(
    hasInvisibleWorkToRecall(rows, ALEX.userId, ALEX.name, NOW),
    false,
    "your own marked-done work must not become a memory prompt",
  );
});
