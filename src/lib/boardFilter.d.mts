/**
 * Hand-written declarations for `boardFilter.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single
 * implementation rather than two hand-maintained descriptions of it.
 */

import type { Item } from "./types";

export type BoardFilter = "all" | "open" | "done" | "mine" | "carried";

export const BOARD_FILTERS: Array<{ id: BoardFilter; label: string }>;

/** True when a search or filter is narrowing the board at all. */
export function isBoardFilterActive(
  query: string | null | undefined,
  filter: BoardFilter,
): boolean;

/**
 * Narrow the board to what the reader is looking for.
 *
 * Text match is a case-insensitive substring over the capture's own words and
 * nothing else — see the module header for what is deliberately absent.
 */
export function filterBoardItems(
  items: Array<Item> | null | undefined,
  query: string | null | undefined,
  filter: BoardFilter,
  userId?: string,
): Array<Item>;
