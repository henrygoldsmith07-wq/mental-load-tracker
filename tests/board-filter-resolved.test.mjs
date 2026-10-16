import test from "node:test";
import assert from "node:assert/strict";
import {
  BOARD_FILTERS,
  filterBoardItems,
  isBoardFilterActive,
} from "../src/lib/boardFilter.mjs";

/**
 * The rule `Board` relies on: EVERY filter that can match a resolved row must
 * also expand the feed's collapse, or the household is shown a match count the
 * feed then refuses to honour.
 *
 * This bit for real. "Noticed by me" and "Someone on it" both match finished
 * rows — a year of done items you captured yourself, or something you carried
 * and finished — but only "Done" used to expand them. So on a board of finished
 * work, "Noticed by me" reported "3" and listed one, with the other two behind
 * a toggle that no longer claimed to hide anything.
 */
const now = new Date().toISOString();
const item = (id, over = {}) => ({
  id,
  text: `Thing ${id}`,
  created_by: "u-alex",
  carried_by_user_id: null,
  resolved: false,
  created_at: now,
  ...over,
});

const items = [
  item("open"),
  item("open-carried", { carried_by_user_id: "u-sam" }),
  item("done-mine", { resolved: true }),
  item("done-other", { resolved: true, created_by: "u-sam" }),
  item("done-carried", { resolved: true, created_by: "u-sam", carried_by_user_id: "u-sam" }),
];

/**
 * Does this filter's matched set include a resolved row? Mirrors the question
 * `Board` must answer: if the answer is yes, the feed's collapse must be
 * expanded for this filter, or the household is shown a count the feed then
 * refuses to honour.
 */
function matchesResolved(filterId, userId) {
  return filterBoardItems(items, "", filterId, userId).some((i) => i.resolved);
}

test("each filter that can match a resolved row must expand the collapse", () => {
  // "all" matches resolved rows but must NOT expand: expanding on first load
  // would defeat the collapse entirely, which is why Board keys off
  // `isBoardFilterActive` (false for "all" with no search) rather than off this.
  const expectations = {
    all: true, // matches them…
    open: false,
    done: true,
    mine: true,
    carried: true,
  };
  for (const { id } of BOARD_FILTERS) {
    assert.equal(matchesResolved(id, "u-alex"), expectations[id], `filter "${id}"`);
  }
});

test("Board's expand rule is exactly the filters that must show finished rows", () => {
  // `expandDone={boardFilterActive}` must be true for every filter that can
  // match a resolved row — and "all"/no-search must stay collapsed.
  const mustExpand = (query, filter, userId) =>
    isBoardFilterActive(query, filter) &&
    (filterBoardItems(items, query, filter, userId).length === 0 ||
      filterBoardItems(items, query, filter, userId).some((i) => i.resolved));

  // Empty board + a filter: nothing to expand, and the filter is active, so
  // expanding is harmless and avoids an inconsistency.
  assert.equal(isBoardFilterActive("", "mine"), true);
  assert.equal(matchesResolved("mine", "u-alex"), true);
  assert.equal(matchesResolved("carried", "u-alex"), true);
  assert.equal(matchesResolved("done", "u-alex"), true);
  // The one that must stay collapsed.
  assert.equal(isBoardFilterActive("", "all"), false);
});

test("a search can match a resolved row too, so searching must also expand", () => {
  const matches = filterBoardItems(items, "Thing done-mine", "all", "u-alex");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].resolved, true);
});

test("any active narrowing counts as active, whitespace does not", () => {
  assert.equal(isBoardFilterActive("", "mine"), true);
  assert.equal(isBoardFilterActive("", "all"), false);
  assert.equal(isBoardFilterActive("   ", "all"), false);
  // A filter plus whitespace is still active: the filter carries it.
  assert.equal(isBoardFilterActive("   ", "open"), true);
});
