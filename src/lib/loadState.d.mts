/**
 * Types for the unresolved-load model.
 *
 * The module itself is plain .mjs so it is importable unchanged by the
 * node --test suites and by the client bundles. This file states the
 * contract and duplicates no logic.
 */

export const STALE_OPEN_WEEKS: number;
export const UNHELD_PREVIEW_LIMIT: number;
/** Defined once in rhythm.mjs; re-exported here for existing callers. */
export const CLOCK_SKEW_TOLERANCE_MS: number;

export type OpenLooseEnd = {
  id: string | undefined;
  text: string | undefined;
  createdAt: string | undefined;
  weeksOpen: number | null;
  agePhrase: string | null;
  stale: boolean;
  capturedThisWeek: boolean;
  carriedByUserId: string | null;
  /** True when that carrier came from a standing responsibility, not this row. */
  carriedAsStanding: boolean;
};

export type UnheldPreview = {
  id: string | undefined;
  text: string | undefined;
  agePhrase: string | null;
  stale: boolean;
};

export type UnresolvedLoad = {
  openCount: number;
  carriedCount: number;
  unheldCount: number;
  staleCount: number;
  thisWeekCount: number;
  oldestWeeks: number;
  unheldPreview: UnheldPreview[];
  hasAnything: boolean;
};

export type RedistributionPrompt = {
  id: string;
  text: string;
  agePhrase: string | null;
  sentence: string;
};

export function daysOpen(item: { created_at?: string } | null | undefined, now?: Date): number | null;
export function weeksOpen(item: { created_at?: string } | null | undefined, now?: Date): number | null;
export function openAgePhrase(
  item: { created_at?: string } | null | undefined,
  now?: Date,
): string | null;
export function openLooseEnds(
  items: Array<object> | null | undefined,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): OpenLooseEnd[];
export function unresolvedLoad(
  items: Array<object> | null | undefined,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): UnresolvedLoad;
export function describeUnresolvedLoad(
  load: UnresolvedLoad | null | undefined,
): string | null;
export function buildRedistributionPrompt(
  items: Array<object> | null | undefined,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): RedistributionPrompt | null;

/** The shape `loadState` needs from a standing responsibility carry. */
export type ResponsibilityCarryLike = {
  label: string;
  carried_by_user_id: string;
};