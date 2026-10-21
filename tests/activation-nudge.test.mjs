import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * The activation nudge.
 *
 * Almost everything Noticed is for needs two people: the drift observation, the
 * redistribution prompt, the noticing balance. A household of one therefore got
 * a fraction of the product with nothing anywhere saying why, because the only
 * invite control lived inside the bottom "Household and settings" disclosure.
 *
 * These assert the shape of the fix rather than its pixels: that the panel
 * exists, that it is gated on the ROSTER (not on the item record, which cannot
 * see a partner who has not captured anything), and that it disappears once
 * there are two people.
 */
const source = readFileSync(
  new URL("../src/components/WaitingForPartner.tsx", import.meta.url),
  "utf8",
);
const board = readFileSync(
  new URL("../src/components/Board.tsx", import.meta.url),
  "utf8",
);

test("the invite prompt is offered above the capture box, not buried in settings", () => {
  const nudgeAt = board.indexOf("<WaitingForPartner");
  const captureAt = board.indexOf('aria-labelledby="board-capture"');
  const settingsAt = board.indexOf('title="Household and settings"');

  assert.ok(nudgeAt > 0, "the board must render the prompt");
  assert.ok(captureAt > 0 && settingsAt > 0, "the board still has both regions");
  assert.ok(
    nudgeAt < captureAt,
    "the prompt must sit above the capture box — it is the action that unlocks the rest",
  );
  assert.ok(nudgeAt < settingsAt, "and far above the settings disclosure it used to hide in");
});

test("the prompt is gated on the membership roster, not the item record", () => {
  // The same trap the drift gate had: deriving "how many people" from the item
  // record reads a partner who has not captured anything as absent, so the
  // prompt would tell a two-person household it was waiting for a partner.
  assert.match(
    board,
    /!roster\.loading && !roster\.hasTwoPeople/,
    "the gate must be the roster",
  );
  assert.match(board, /waiting=\{!roster\.hasTwoPeople\}/);
  assert.doesNotMatch(
    board,
    /<WaitingForPartner[\s\S]{0,200}partnerId/,
    "the item-record-derived partner id must not decide this",
  );
});

test("the prompt states a fact and offers an action, and never scolds", () => {
  // Copy rules: no count of what the household is missing, no verdict, no
  // implying the partner is a task. One fact, one offer.
  //
  // Scoped to the rendered JSX, not the whole file: the comments deliberately
  // use words like "behind" to explain the layout problem they fixed, and a
  // test that polices prose in comments would forbid describing the bug.
  const jsx = source.slice(source.indexOf("return ("));
  assert.doesNotMatch(jsx, /\byou (?:have|need) to\b/i);
  assert.doesNotMatch(jsx, /\b(?:overdue|behind|should have)\b/i);
  assert.doesNotMatch(jsx, /\b\d+ (?:days|weeks) waiting\b/i);
  assert.match(jsx, /Noticed works with two people/);
  assert.match(jsx, /Invite your partner/);
});

test("the prompt can be declined, and stays declined", () => {
  // A household that does not want to invite anyone must be able to say so.
  // Nagging is the failure mode this product exists to avoid.
  assert.match(source, /Not now/);
  assert.match(source, /setDismissed\(true\)/);
  assert.match(source, /if \(!waiting \|\| dismissed\) return null/);
  // And it stays declined across a reload, not merely until the page is
  // closed. The decline is read back from storage, and written to it.
  assert.match(source, /readNudgeDismissal/);
  assert.match(source, /dismissNudge/);
});

test("the invitation token travels in the URL fragment", () => {
  // Not in the query string: a bearer token in a query string lands in request
  // logs and Referer headers. The settings panel follows the same rule.
  assert.match(source, /#invite=\$\{encodeURIComponent/);
  assert.doesNotMatch(source, /\?invite=\$\{encodeURIComponent/);
});
