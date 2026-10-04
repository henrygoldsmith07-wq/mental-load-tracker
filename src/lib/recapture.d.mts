/**
 * Types for the one-tap re-capture model.
 *
 * The module itself is plain .mjs so it is importable unchanged by the
 * node --test suites and by the client bundles. This file states the
 * contract and duplicates no logic.
 */

export const RECAPTURE_CHIP_LIMIT: number;
export const RECAPTURE_MIN_OCCURRENCES: number;
export const RECAPTURE_MAX_DAYS_SINCE: number;

export type RecaptureSuggestion = {
  id: string;
  label: string;
  occurrences: number;
  weeksSeen: number;
};

export function recaptureSuggestions(
  items: Array<object> | null | undefined,
  options?: { now?: Date; limit?: number },
): RecaptureSuggestion[];