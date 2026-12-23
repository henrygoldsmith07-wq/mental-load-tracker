/**
 * Hand-written declarations for `patterns.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single implementation
 * rather than two hand-maintained descriptions of it.
 *
 * Two fields are deliberately present that the previous hand-rolled type in
 * `MonthlyPatterns.tsx` omitted: `previousCount` and `previousBalance`. The
 * month-over-month trend insight gates on exactly those two, so omitting them
 * made the trend's inputs invisible to the type system entirely.
 */

import type { ResponsibilityCarryLike } from "./loadState.mjs";

export type Member = {
  user_id: string;
  display_name: string;
  color?: string | null;
};

/** One person inside a theme or a recurring responsibility. */
export type ThemePerson = {
  key?: string;
  userId?: string | null;
  name: string;
  count: number;
  color?: string | null;
};

export type MonthlyTheme = {
  id: string;
  label: string;
  count: number;
  people: ThemePerson[];
  /** Last month's capture count for this theme; 0 when there was no prior month. */
  previousCount: number;
  /** Last month's noticing balance, or null when there is nothing to compare. */
  previousBalance: number | null;
  balance: number;
  soloCarry?: number;
};

export type RecurringOpen = {
  text: string;
  occurrences: number;
  bounced: boolean;
  firstSeen?: string;
  firstSeenAt?: string;
  weeksBack?: number;
  noticedBy: (
    | [string, number]
    | [string, number, string | null, string]
  )[];
};

export type MonthlyInsight = {
  id: string;
  kind: string;
  sentence: string;
  starter: string;
};

export type QuietForecast = {
  weekday: string;
  count: number;
  total: number;
  sentence: string;
};

export type UpcomingEntry = {
  text: string;
  label: string;
  daysAhead: number;
};

export type MonthlyReview = {
  themes: MonthlyTheme[];
  recurringOpen: RecurringOpen[];
  upcoming: UpcomingEntry[];
  forecast: QuietForecast | null;
  insights: MonthlyInsight[];
  /**
   * Null unless the household has actually said who did the work. Callers show
   * nothing at all rather than falling back to a capture-derived guess.
   */
  attributionSummary: string | null;
  attribution: unknown;
  rhythms: unknown[];
};

export type AwarenessQuestion = {
  id: string;
  prompt: string;
  options: Array<{ id: string; label: string }>;
  correctId: string;
} | null;

export const CONCENTRATION_MIN_NOTICES: number;
export const CONCENTRATION_MIN_SHARE: number;
export const TREND_MIN_PREV_COUNT: number;
export const BALANCE_TREND_DELTA: number;
export const SOLO_CARRY_MIN_NOTICES: number;
export const SOLO_CARRY_MIN_RESOLUTIONS: number;

export const FORECAST_MIN_ITEMS: number;
export const FORECAST_MIN_DAY_COUNT: number;
export const FORECAST_MIN_SHARE: number;
export const FORECAST_WEEKS_BACK: number;

export function findRecurringOpen(
  items: Array<Record<string, unknown>>,
  endMs: number,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): RecurringOpen[];

export function parseUpcomingDay(text: string, now?: Date): number | null;

export function findUpcoming(
  items: Array<Record<string, unknown>>,
  now?: Date,
  limit?: number,
): UpcomingEntry[];

export function buildInsights(
  themes: MonthlyTheme[],
  recurringOpen: RecurringOpen[],
  attribution?: unknown,
  now?: Date,
): MonthlyInsight[];

export function findQuietForecast(
  items: Array<Record<string, unknown>>,
  now?: Date,
): QuietForecast | null;

/**
 * `members` is NOT optional in practice. Omitting it leaves the doer resolver
 * with no partner id, so `canComparePeople` can never become true and the
 * `attributed-doing` insight plus the `attributed-doer` probe are silently
 * unreachable — while a sibling panel that does receive members still prints
 * the attribution sentence. Pass the household's members.
 */
export function buildMonthlyReview(
  items: Array<Record<string, unknown>>,
  now?: Date,
  members?: Member[] | null,
  carries?: ResponsibilityCarryLike[],
): MonthlyReview;

export function makeAwarenessQuestion(
  review: MonthlyReview | null,
  reviewerName?: string | null,
  reviewerUserId?: string | null,
): AwarenessQuestion;

export function scoreAwarenessAnswer(
  question: AwarenessQuestion,
  chosenId: string | null | undefined,
): boolean | null;

/**
 * Re-exported from the rhythm engine rather than redefined. There is exactly
 * one definition of "how evenly was this split"; see rhythm.mjs.
 */
export function balanceFromShares(topShare: number, peopleCount?: number): number;