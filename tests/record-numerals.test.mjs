/**
 * The counted facts in "What the record actually shows" are numerals, not a
 * footnote.
 *
 * The design bar asks for big numerals. The value beside a counted fact was
 * text-sm text-zinc-500, so on a phone the count — the one thing in the row
 * that is actually counted — sat furthest from the eye, and because the row
 * used items-baseline it hung at the bottom of a three-line label instead of
 * lining up with it. This guards the size, the weight and the top alignment.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(
  new URL("../src/components/LongitudinalNoticeBalance.tsx", import.meta.url),
  "utf8",
);

test("a counted fact shows its value as a numeral, top-aligned with its label", () => {
  assert.match(source, /text-xl font-semibold[^"]*tabular-nums/, "the fact value is a big numeral");
  assert.doesNotMatch(
    source,
    /text-sm tabular-nums text-zinc-500/,
    "the fact value is not a small grey footnote any more",
  );
  assert.match(source, /items-start justify-between/, "the numeral tops out with the label it belongs to");
});
