import test from "node:test";
import assert from "node:assert/strict";

import {
  BOARD_FILTERS,
  filterBoardItems,
  isBoardFilterActive,
} from "../src/lib/boardFilter.mjs";

/** Minimal Item shape — the filter reads only these fields. */
function item(overrides) {
  return {
    id: "i",
    text: "",
    created_by: null,
    resolved: false,
    carried_by_user_id: null,
    ...overrides,
  };
}

const SCHOOL = item({ id: "school", text: "School form needs signing", created_by: "u-sam" });
const TABLETS = item({
  id: "tablets",
  text: "Nearly out of washing tablets",
  created_by: "u-alex",
  resolved: true,
});
const CARRIED = item({
  id: "supplies",
  text: "Buy bin bags",
  created_by: "u-alex",
  carried_by_user_id: "u-sam",
});

const BOARD = [SCHOOL, TABLETS, CARRIED];

test("no filter and no search returns the board unchanged", () => {
  assert.deepEqual(filterBoardItems(BOARD, "", "all", "u-sam"), BOARD);
});

test("search matches the capture's own words, ignoring case and surrounding space", () => {
  assert.deepEqual(filterBoardItems(BOARD, "  WASHING  ", "all", "u-sam").map((i) => i.id), [
    "tablets",
  ]);
});

test("a search that matches nothing returns an empty list rather than the board", () => {
  // This is the case the empty state has to distinguish from a genuinely empty
  // board; a filter that silently fell back to "everything" would make the
  // board unsearchable without appearing to be.
  assert.deepEqual(filterBoardItems(BOARD, "dentist", "all", "u-sam"), []);
});

test("open and done are complements over the same board", () => {
  const open = filterBoardItems(BOARD, "", "open", "u-sam").map((i) => i.id);
  const done = filterBoardItems(BOARD, "", "done", "u-sam").map((i) => i.id);
  assert.deepEqual(open, ["school", "supplies"]);
  assert.deepEqual(done, ["tablets"]);
  assert.equal(open.length + done.length, BOARD.length);
});

test("'noticed by me' is who captured it, not who did the work", () => {
  // 'supplies' is carried BY sam but was captured by alex, so it must not
  // appear under sam's "noticed by me": the two answer different questions and
  // collapsing them is exactly the confusion the copy warns about.
  assert.deepEqual(filterBoardItems(BOARD, "", "mine", "u-sam").map((i) => i.id), ["school"]);
  assert.deepEqual(filterBoardItems(BOARD, "", "mine", "u-alex").map((i) => i.id), [
    "tablets",
    "supplies",
  ]);
});

test("'noticed by me' with no signed-in user matches nothing, not everything", () => {
  assert.deepEqual(filterBoardItems(BOARD, "", "mine", undefined), []);
});

test("'someone on it' means somebody has taken it on", () => {
  assert.deepEqual(filterBoardItems(BOARD, "", "carried", "u-sam").map((i) => i.id), ["supplies"]);
});

test("'someone on it' includes rows covered by a standing responsibility", () => {
  // withResponsibilityCarries annotates this row and describeCarry renders it
  // as "part of something you have got". A filter that hid it would make the
  // same screen say both "someone has got this" and "nobody has" — the exact
  // contradiction the resolution rule exists to prevent.
  const standing = item({
    id: "standing",
    text: "Household supplies run",
    responsibility_carried_by: "u-alex",
  });
  assert.deepEqual(filterBoardItems([standing], "", "carried", "u-alex").map((i) => i.id), [
    "standing",
  ]);
  // "Someone on it" is not viewer-specific: the row is covered whether the
  // reader is its carrier or their partner.
  assert.deepEqual(filterBoardItems([standing], "", "carried", "u-sam").map((i) => i.id), [
    "standing",
  ]);
});

test("search and filter combine rather than one overriding the other", () => {
  assert.deepEqual(filterBoardItems(BOARD, "school", "done", "u-sam"), []);
  assert.deepEqual(filterBoardItems(BOARD, "buy", "carried", "u-sam").map((i) => i.id), [
    "supplies",
  ]);
});

test("a capture with no text does not throw when searched", () => {
  const blank = item({ id: "blank", text: undefined });
  assert.deepEqual(filterBoardItems([blank], "school", "all", "u-sam"), []);
  assert.deepEqual(filterBoardItems([blank], "", "all", "u-sam"), [blank]);
});

test("a withdrawn capture is neither open nor done, and cannot be carried", () => {
  const withdrawn = item({
    id: "withdrawn",
    text: "Typo: bins rota",
    created_by: "u-sam",
    retracted_at: "2026-12-20T10:00:00.000Z",
    carried_by_user_id: "u-sam",
  });
  const board = [...BOARD, withdrawn];

  assert.deepEqual(
    filterBoardItems(board, "", "open", "u-sam").map((i) => i.id),
    ["school", "supplies"],
  );
  assert.deepEqual(filterBoardItems(board, "", "done", "u-sam").map((i) => i.id), ["tablets"]);
  assert.deepEqual(
    filterBoardItems(board, "", "carried", "u-sam").map((i) => i.id),
    ["supplies"],
  );
  // It stays on the board and under its capturer's own captures so it can be
  // put back.
  assert.deepEqual(
    filterBoardItems(board, "", "all", "u-sam").map((i) => i.id),
    ["school", "tablets", "supplies", "withdrawn"],
  );
  assert.deepEqual(
    filterBoardItems(board, "", "mine", "u-sam").map((i) => i.id),
    ["school", "withdrawn"],
  );
});

test("a whitespace-only search is not an active filter", () => {
  // Otherwise the board would report "Nothing matches" on a search box that
  // has only ever contained a stray space.
  assert.equal(isBoardFilterActive("   ", "all"), false);
  assert.equal(isBoardFilterActive("", "all"), false);
  assert.equal(isBoardFilterActive("", "open"), true);
  assert.equal(isBoardFilterActive("school", "all"), true);
});

test("every filter id has a distinct label and every id is handled", () => {
  const labels = BOARD_FILTERS.map((f) => f.label);
  assert.equal(new Set(labels).size, labels.length);
  for (const { id } of BOARD_FILTERS) {
    assert.doesNotThrow(() => filterBoardItems(BOARD, "", id, "u-sam"));
  }
});
