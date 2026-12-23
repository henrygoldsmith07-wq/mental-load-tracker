/**
 * Finding one capture in a long board.
 *
 * This lives in `src/lib` as a `.mjs` module rather than beside the component
 * for two reasons that are the same reason: the repo keeps every piece of pure
 * reasoning over the item record here, so it can be imported directly by
 * `node --test` without a bundler, and so the same rules can be reused by any
 * other surface later. A `.tsx` file can be asserted about only by reading its
 * source as text.
 *
 * Nothing here touches the network or storage, deliberately. The record is
 * shared, but "which school form was that from Tuesday" is a reading problem
 * for one person, not a fact about the household, so it never becomes a
 * request and never becomes persisted state.
 */

/** @typedef {import("@/lib/types").Item} Item */

/**
 * @typedef {"all" | "open" | "done" | "mine" | "carried"} BoardFilter
 */

/** @type {Array<{ id: BoardFilter; label: string }>} */
export const BOARD_FILTERS = [
  { id: "all", label: "Everything" },
  { id: "open", label: "Still open" },
  { id: "done", label: "Done" },
  { id: "mine", label: "Noticed by me" },
  { id: "carried", label: "Someone on it" },
];

/** True when a search or filter is narrowing the board at all. */
export function isBoardFilterActive(query, filter) {
  return (typeof query === "string" ? query.trim().length > 0 : false) || filter !== "all";
}

/**
 * Narrow the board to what the reader is looking for.
 *
 * Text match is a case-insensitive substring over the capture's own words and
 * nothing else: no stemming, no fuzzy matching, and no search over attribution
 * or dates, because a search that silently answers a different question than
 * the one asked is worse than one that reports nothing.
 *
 * @param {Item[]} items
 * @param {string} query
 * @param {BoardFilter} filter
 * @param {string} [userId]
 * @returns {Item[]}
 */
export function filterBoardItems(items, query, filter, userId) {
  const needle = typeof query === "string" ? query.trim().toLowerCase() : "";
  return items.filter((item) => {
    // A withdrawn capture is not open load and not finished work: the capturer
    // said it should not have existed. It stays on the board (so it can be put
    // back) but neither "Still open" nor "Done" nor "Someone on it" may count
    // it, or the filter would contradict the review's open count.
    if (filter === "open" && (item.resolved || item.retracted_at)) return false;
    if (filter === "done" && (!item.resolved || item.retracted_at)) return false;
    if (filter === "mine" && item.created_by !== userId) return false;
    // The row may be covered by a standing responsibility instead of a
    // direct carry. withResponsibilityCarries has already annotated it, and
    // describeCarry rendered that as "someone has got this" — the filter must
    // answer the same question or the board contradicts itself on one screen.
    if (
      filter === "carried" &&
      (item.retracted_at || (!item.carried_by_user_id && !item.responsibility_carried_by))
    ) {
      return false;
    }
    if (needle && !String(item.text ?? "").toLowerCase().includes(needle)) return false;
    return true;
  });
}
