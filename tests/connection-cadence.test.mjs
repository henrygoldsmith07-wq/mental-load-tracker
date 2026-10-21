import test from "node:test";
import assert from "node:assert/strict";
import {
  RESPONSIVE_POLL_MS,
  etagForItems,
  etagMatches,
  itemsFingerprint,
  nextPollPlan,
  pruneConfirmedNonces,
} from "../src/lib/connection.mjs";

/**
 * The board polls the server for a copy of the household's items. On a metered
 * connection every one of those requests is somebody's data, and this app
 * lives on phones — so the cost has to be paid somewhere other than latency.
 *
 * It is paid in bytes. A poll that finds nothing is answered with an empty
 * response, because the request carries the validator the last answer gave
 * it. The interval itself does not move: this is a two-person board, and the
 * thing it exists for is the *other* person's activity.
 */
const item = (overrides = {}) => ({
  id: "row-1",
  text: "School form needs signing",
  resolved: false,
  resolved_at: null,
  retracted_at: null,
  carried_by_user_id: null,
  resolution_scope: null,
  ...overrides,
});

test("the board keeps its cadence while the household is using it", () => {
  const plan = nextPollPlan({ ok: true });
  assert.equal(plan.delayMs, RESPONSIVE_POLL_MS);
});

test("the cadence does not stretch when the board goes quiet", () => {
  // This is the load-bearing decision. An earlier version relaxed the
  // interval to a minute once the polls stopped finding anything, on the
  // reasoning that a board nobody is looking at has nothing to show. But a
  // person with the board open in a background tab, waiting for their partner
  // to capture something, is looking at it in every sense that matters — and
  // the product's own e2e suite holds the board to appearing within
  // twenty-five seconds. A minute-long gap is a minute-long gap.
  const quiet = nextPollPlan({ ok: true });
  const quieter = nextPollPlan({ ok: true });
  assert.equal(quiet.delayMs, RESPONSIVE_POLL_MS);
  assert.equal(quieter.delayMs, RESPONSIVE_POLL_MS);
});

test("the board never waits longer than the product promises to show a partner's change", () => {
  // The budget is not invented here: the product's own end-to-end suite
  // waits twenty-five seconds for a partner's capture to appear on the other
  // page, and that is how long a person waits for the thing they asked for.
  // The poll interval has to fit inside it, with room for the request
  // itself, or the board stops keeping up with the other person.
  const LIVENESS_BUDGET_MS = 25_000;
  assert.ok(
    RESPONSIVE_POLL_MS <= LIVENESS_BUDGET_MS,
    `the board would wait ${RESPONSIVE_POLL_MS}ms for a partner's capture, ` +
      `but the product promises ${LIVENESS_BUDGET_MS}ms`,
  );
});

test("a failing poll backs off whatever else is true", () => {
  // A server that is already struggling must not be polled hard.
  const plan = nextPollPlan({ ok: false, failureDelayMs: 120_000 });
  assert.equal(plan.delayMs, 120_000);
});

/**
 * The fingerprint is what makes an unchanged board recognisable as unchanged.
 * It is what the client compares to decide whether there is anything to draw,
 * and what the server hashes into the validator it hands back.
 */
test("the same board always has the same fingerprint", () => {
  const a = itemsFingerprint([item(), item({ id: "row-2", text: "Bins" })]);
  const b = itemsFingerprint([item(), item({ id: "row-2", text: "Bins" })]);
  assert.equal(a, b);
});

test("a board that changed has a different fingerprint", () => {
  const before = itemsFingerprint([item()]);
  const after = itemsFingerprint([item({ resolved: true, resolved_at: "2026-10-21T10:00:00.000Z" })]);
  assert.notEqual(before, after);
});

test("everything a person can see is part of the fingerprint", () => {
  const base = itemsFingerprint([item()]);
  const changes = [
    { text: "Something else" },
    { resolved: true, resolved_at: "2026-10-21T10:00:00.000Z" },
    { retracted_at: "2026-10-21T10:00:00.000Z" },
    { carried_by_user_id: "user-2" },
    { resolution_scope: "user-2" },
  ];
  for (const change of changes) {
    assert.notEqual(base, itemsFingerprint([item(change)]), JSON.stringify(change));
  }
});

test("the validator is stable for the same board and different for another", () => {
  const board = [item()];
  assert.equal(etagForItems(board), etagForItems([item()]));
  assert.notEqual(etagForItems(board), etagForItems([item({ text: "Bins" })]));
  assert.match(etagForItems(board), /^"[0-9a-f]{16}"$/);
});

test("the validator matches the client's own copy and nobody else's", () => {
  const etag = etagForItems([item()]);
  assert.equal(etagMatches(etag, etag), true);
  assert.equal(etagMatches(`"other"`, etag), false);
  assert.equal(etagMatches("", etag), false);
  assert.equal(etagMatches(undefined, etag), false);
});

test("a list of validators matches when any one of them does", () => {
  // `If-None-Match` is a list, and the specification says any one entry
  // matching is enough.
  const etag = etagForItems([item()]);
  assert.equal(etagMatches(`"other", ${etag}`, etag), true);
  assert.equal(etagMatches(`"other", "another"`, etag), false);
});

test("a weak validator still matches its strong one", () => {
  const etag = etagForItems([item()]);
  assert.equal(etagMatches(`W/${etag}`, etag), true);
});

/**
 * A confirmed nonce exists to stop an optimistic capture being drawn twice in
 * the moment between the server confirming it and the queue dropping it. Once
 * the write is gone the nonce is dead weight — and keeping every nonce for
 * the life of the tab is a set that grows with every capture ever made.
 */
test("a confirmed nonce only matters while its capture is still queued", () => {
  const pending = [{ nonce: "a" }, { nonce: "b" }];
  const confirmed = new Set(["a", "b", "c"]);

  const pruned = pruneConfirmedNonces(confirmed, pending);
  assert.deepEqual([...pruned].sort(), ["a", "b"]);
  assert.equal(pruned.has("c"), false);
});

test("the confirmed-nonce set is bounded by the outstanding queue, not by history", () => {
  // A hundred captures over the life of a tab, each confirmed and dropped.
  let confirmed = new Set();
  let pending = [];
  for (let index = 0; index < 100; index += 1) {
    const nonce = `nonce-${index}`;
    pending = [...pending, { nonce }];
    confirmed = new Set([...confirmed, nonce]);
    pending = pending.filter((entry) => entry.nonce !== nonce);
    confirmed = pruneConfirmedNonces(confirmed, pending);
  }

  assert.equal(confirmed.size, 0);
  assert.equal(pending.length, 0);
});

test("pruning never drops a nonce whose row is still waiting to be drawn", () => {
  const confirmed = new Set(["a"]);
  const pruned = pruneConfirmedNonces(confirmed, [{ nonce: "a" }]);
  assert.equal(pruned.has("a"), true);
});

test("pruning tolerates an empty or malformed queue", () => {
  assert.equal(pruneConfirmedNonces(new Set(["a"]), []).size, 0);
  assert.equal(pruneConfirmedNonces(new Set(), []).size, 0);
  assert.equal(pruneConfirmedNonces(new Set(["a"]), undefined).size, 0);
  assert.equal(pruneConfirmedNonces(new Set(["a"]), [{}]).size, 0);
});
