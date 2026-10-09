import test from "node:test";
import assert from "node:assert/strict";

import {
  finishReview,
  isWeekFinished,
  isWeekOpen,
  openReview,
  pruneReviewProgress,
  readReviewProgress,
  reviewProgressStorageKey,
  reviewWeekKey,
} from "../src/lib/reviewProgress.mjs";

/**
 * The review is the product, and it is a ritual: you sit down, work down seven
 * steps, and reach the end. That state used to live in one `useState`, so a
 * reload mid-review lost your place and a week you had finished looked exactly
 * like one you had never started.
 *
 * These assert the durability and the week-boundary behaviour, which is the
 * part that has to be right: "finished" must expire on its own when the week
 * turns over, and must not expire at any other moment.
 */
function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

/** Local components, per the repo's testing style — week boundaries are local. */
const MONDAY = new Date(2026, 9, 5, 12, 0, 0); // 5 Oct 2026 is a Monday
const WEDNESDAY = new Date(2026, 9, 7, 12, 0, 0);
const NEXT_MONDAY = new Date(2026, 9, 12, 12, 0, 0);

test("a finished week stays finished across a reload", () => {
  const storage = memoryStorage();
  const key = reviewProgressStorageKey("h1", "u1");

  openReview(storage, MONDAY, key);
  finishReview(storage, MONDAY, key);

  // A fresh read is what a reload does.
  const reloaded = readReviewProgress(storage, key);
  assert.equal(isWeekFinished(reloaded, MONDAY), true);
  assert.equal(isWeekOpen(reloaded, MONDAY), false, "a finished week collapses to the entry point");
});

test("an opened week is open, and stays open mid-week", () => {
  const storage = memoryStorage();
  const key = reviewProgressStorageKey("h1", "u1");

  openReview(storage, MONDAY, key);
  assert.equal(isWeekOpen(readReviewProgress(storage, key), MONDAY), true);
  // Same week, later day: still open. The boundary is the week, not the day.
  assert.equal(isWeekOpen(readReviewProgress(storage, key), WEDNESDAY), true);
});

test("finished expires by itself when the week turns over", () => {
  // Nothing has to run to expire it — the week key changes and the old entry
  // simply stops matching. That is why this is derived, not stored.
  const storage = memoryStorage();
  const key = reviewProgressStorageKey("h1", "u1");
  openReview(storage, MONDAY, key);
  finishReview(storage, MONDAY, key);

  const progress = readReviewProgress(storage, key);
  assert.equal(isWeekFinished(progress, NEXT_MONDAY), false, "a new week is a new review");
  assert.equal(isWeekOpen(progress, NEXT_MONDAY), false);
});

test("re-opening a finished week clears the finish, so the button does something", () => {
  // "Open it again" must not be a button that visibly does nothing.
  const storage = memoryStorage();
  const key = reviewProgressStorageKey("h1", "u1");
  openReview(storage, MONDAY, key);
  finishReview(storage, MONDAY, key);
  openReview(storage, WEDNESDAY, key);

  const progress = readReviewProgress(storage, key);
  assert.equal(isWeekOpen(progress, WEDNESDAY), true);
  assert.equal(isWeekFinished(progress, WEDNESDAY), false);
});

test("progress is per household and per person, never shared", () => {
  const storage = memoryStorage();
  const mine = reviewProgressStorageKey("h1", "u-alex");
  const theirs = reviewProgressStorageKey("h1", "u-sam");
  const otherHousehold = reviewProgressStorageKey("h2", "u-alex");

  assert.notEqual(mine, theirs);
  assert.notEqual(mine, otherHousehold);

  openReview(storage, MONDAY, mine);
  finishReview(storage, MONDAY, mine);

  assert.equal(isWeekFinished(readReviewProgress(storage, mine), MONDAY), true);
  assert.equal(
    isWeekFinished(readReviewProgress(storage, theirs), MONDAY),
    false,
    "one partner finishing the review must not mark it done for the other",
  );
});

test("a corrupt or absent record degrades to 'not started', never to a crash", () => {
  const storage = memoryStorage();
  const key = reviewProgressStorageKey("h1", "u1");
  assert.deepEqual(readReviewProgress(storage, key), {});

  storage.setItem(key, "not json");
  assert.deepEqual(readReviewProgress(storage, key), {});

  storage.setItem(key, "[1,2,3]");
  assert.deepEqual(readReviewProgress(storage, key), {}, "an array is not a progress record");

  assert.equal(isWeekFinished({}, MONDAY), false);
  assert.equal(isWeekOpen({}, MONDAY), false);
});

test("storage that throws leaves the review usable, just forgetful", () => {
  const hostile = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };
  const key = reviewProgressStorageKey("h1", "u1");
  assert.deepEqual(readReviewProgress(hostile, key), {});
  // Must not throw: the review works fine without remembering where you were.
  assert.doesNotThrow(() => openReview(hostile, MONDAY, key));
  assert.doesNotThrow(() => finishReview(hostile, MONDAY, key));
});

test("the record stays bounded, and pruning keeps the recent weeks", () => {
  const storage = memoryStorage();
  const key = reviewProgressStorageKey("h1", "u1");
  const longAgo = new Date(2024, 0, 6, 12, 0, 0); // well over a year before
  openReview(storage, longAgo, key);
  finishReview(storage, longAgo, key);
  openReview(storage, MONDAY, key);

  const pruned = pruneReviewProgress(readReviewProgress(storage, key), MONDAY);
  const weeks = Object.keys(pruned);
  assert.equal(weeks.length, 1, "old entries are dropped");
  assert.equal(weeks[0], reviewWeekKey(MONDAY), "the current week survives");
});

test("the week key matches the app's Sunday-start weeks", () => {
  // Sunday and the following Saturday are the same week; the next Sunday is
  // not. This is the boundary everything else here depends on.
  const sunday = new Date(2026, 9, 4, 23, 0, 0);
  const saturday = new Date(2026, 9, 10, 1, 0, 0);
  const nextSunday = new Date(2026, 9, 11, 12, 0, 0);

  assert.equal(reviewWeekKey(sunday), reviewWeekKey(saturday));
  assert.notEqual(reviewWeekKey(saturday), reviewWeekKey(nextSunday));
  assert.equal(reviewWeekKey(MONDAY), reviewWeekKey(sunday));
});
