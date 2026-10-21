import test from "node:test";
import assert from "node:assert/strict";
import {
  NUDGE_DISMISSAL_DAYS,
  dismissNudge,
  isNudgeDismissed,
  nudgeDismissalStorageKey,
  readNudgeDismissal,
} from "../src/lib/nudge.mjs";

/**
 * The activation nudge's decline.
 *
 * "Not now" was a `useState` and nothing else, so the promise lasted exactly
 * as long as the page: the panel was back on the next reload, which is the
 * same as never having offered the choice at all.
 *
 * These are about the promise being kept, and about how long it is kept for.
 */

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    get size() {
      return map.size;
    },
  };
}

const household = "household-abc";
const key = nudgeDismissalStorageKey(household);

test("a decline is remembered", () => {
  const storage = fakeStorage();
  const now = new Date("2026-03-01T09:00:00Z");

  dismissNudge(storage, key, now);

  const read = readNudgeDismissal(storage, key);
  assert.equal(read, now.getTime());
  assert.equal(isNudgeDismissed(read, now), true);
});

test("the panel stays down after a reload", () => {
  const storage = fakeStorage();
  const now = new Date("2026-03-01T09:00:00Z");
  dismissNudge(storage, key, now);

  // A reload is a fresh read of the same storage, which is what the panel
  // does when it mounts again.
  const read = readNudgeDismissal(storage, key);
  assert.equal(isNudgeDismissed(read, new Date("2026-03-01T21:00:00Z")), true);
});

test("the decline lapses, because not now is not never", () => {
  const storage = fakeStorage();
  const now = new Date("2026-03-01T09:00:00Z");
  dismissNudge(storage, key, now);
  const read = readNudgeDismissal(storage, key);

  const day = 24 * 60 * 60 * 1000;
  // Still down the day before it lapses.
  assert.equal(
    isNudgeDismissed(read, new Date(now.getTime() + (NUDGE_DISMISSAL_DAYS - 1) * day)),
    true,
  );
  // And back the day after it does: somebody who changes their mind hears
  // about it again, rather than having to go looking for it in a disclosure
  // at the bottom of the page.
  assert.equal(
    isNudgeDismissed(read, new Date(now.getTime() + (NUDGE_DISMISSAL_DAYS + 1) * day)),
    false,
  );
});

test("a decline for one household does not silence another", () => {
  const storage = fakeStorage();
  const now = new Date("2026-03-01T09:00:00Z");
  dismissNudge(storage, nudgeDismissalStorageKey("household-abc"), now);

  const other = readNudgeDismissal(storage, nudgeDismissalStorageKey("household-xyz"));
  assert.equal(other, null);
  assert.equal(isNudgeDismissed(other, now), false);
});

test("a corrupt record reads as no decline at all", () => {
  const storage = fakeStorage({ [key]: "not json at all" });
  assert.equal(readNudgeDismissal(storage, key), null);
  assert.equal(isNudgeDismissed(null, new Date()), false);

  const jsonButWrong = fakeStorage({ [key]: JSON.stringify({ dismissedAt: "whenever" }) });
  assert.equal(readNudgeDismissal(jsonButWrong, key), null);
});

test("a clock that has gone backwards shows the panel rather than losing it", () => {
  const storage = fakeStorage();
  const now = new Date("2026-03-01T09:00:00Z");
  dismissNudge(storage, key, now);
  const read = readNudgeDismissal(storage, key);

  // The record says "declined in the future", which means the clock moved.
  // Showing the panel is the safe reading; hiding it forever is not.
  assert.equal(isNudgeDismissed(read, new Date(now.getTime() - 60_000)), false);
});

test("storage that refuses to keep the record does not break the panel", () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("quota exceeded");
    },
  };
  // The promise cannot be kept, so the nudge comes back. It must not throw.
  dismissNudge(storage, key, new Date());
  assert.equal(isNudgeDismissed(readNudgeDismissal(storage, key), new Date()), false);
});
