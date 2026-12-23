/**
 * Types for the one weekly review.
 *
 * The module itself is plain .mjs so it is importable unchanged by the
 * node --test suites and by the client bundles. This file states the
 * contract and duplicates no logic.
 */

export const COMING_BACK_LIMIT: number;
export const COMING_BACK_MIN_WEEKS: number;
export const NEXT_UP_MIN_WEEKS: number;
export const NEXT_UP_MIN_CONSISTENCY: number;

export type WhatHappened = {
  noticed: number;
  markedDone: number;
  /** This week's captures that are unresolved. NOT the household's open load. */
  thisWeekOpen: number;
  recurring: number;
  headline: string | null;
  themes: Array<{ id: string; label: string; count: number }>;
  hasData: boolean;
};

export type WhatIsStillOpen = {
  openCount: number;
  carriedCount: number;
  unheldCount: number;
  staleCount: number;
  thisWeekCount: number;
  oldestWeeks: number;
  unheldPreview: Array<{
    id: string | undefined;
    text: string | undefined;
    agePhrase: string | null;
    stale: boolean;
  }>;
  hasAnything: boolean;
  sentence: string | null;
};

export type Redistribution = {
  id: string;
  text: string;
  agePhrase: string | null;
  sentence: string;
};

export type InvisibleObservation = {
  id: string;
  sentence: string;
  starter: string;
};

export type WhatWasInvisible = {
  observations: InvisibleObservation[];
  attributionSummary: string | null;
  canComparePeople: boolean;
  hasAnything: boolean;
};

export type ComingBackEntry = {
  id: string;
  label: string;
  times: number;
  weeks: number;
  sentence: string;
  stillOpen: number;
  bounced: boolean;
  typicalDay: string | null;
};

export type NextUpEntry = {
  id: string;
  label: string;
  when: string;
  daysUntil: number;
  sentence: string;
};

export type ConversationPrompt = {
  id: string;
  sentence: string;
};

export type WeeklyReview = {
  weekKey: string;
  happened: WhatHappened;
  stillOpen: WhatIsStillOpen;
  invisible: WhatWasInvisible;
  comingBack: ComingBackEntry[];
  nextUp: NextUpEntry[];
  conversation: ConversationPrompt;
  redistribution: Redistribution | null;
  nextWeek: NextWeekChange;
  hasReflection: boolean;
};

export function buildWhatHappened(
  items: Array<Record<string, unknown>>,
  now?: Date,
): WhatHappened;
export function buildWhatIsStillOpen(
  items: Array<Record<string, unknown>>,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): WhatIsStillOpen;
export function buildRedistribution(
  items: Array<Record<string, unknown>>,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): Redistribution | null;
export function buildWhatWasInvisible(
  items: Array<Record<string, unknown>>,
  members?: Array<{ user_id: string; display_name: string }> | null,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): WhatWasInvisible;
export function buildWhatComesBack(
  items: Array<Record<string, unknown>>,
  now?: Date,
): ComingBackEntry[];
export function buildWhatMaySurfaceNext(
  items: Array<Record<string, unknown>>,
  now?: Date,
): NextUpEntry[];
export function buildConversationPrompt(
  items: Array<Record<string, unknown>>,
  now?: Date,
  carries?: ResponsibilityCarryLike[],
): ConversationPrompt;

/**
 * A single suggested change for next week. Never carries anybody's name: every
 * candidate is a thing somebody could take on THEMSELVES, because that is the
 * only action this product offers.
 */
export type NextWeekCandidate = {
  id: string;
  kind: "responsibility" | "item" | "release";
  label: string;
  /** The measured fact that produced this candidate. Never optional. */
  because: string;
  action: "carry" | "release";
};

import type { ResponsibilityCarryLike } from "./loadState.mjs";

export type NextWeekChange = {
  id: string;
  question: string;
  sentence: string;
  candidates: NextWeekCandidate[];
};

export function buildNextWeekChange(
  items: Array<Record<string, unknown>>,
  carries?: Array<{ label: string; carried_by_user_id: string }>,
  options?: {
    now?: Date;
    members?: Array<unknown>;
    viewerId?: string | null;
  },
): NextWeekChange;

export function buildWeeklyReview(
  items: Array<Record<string, unknown>>,
  now?: Date,
  members?: Array<{ user_id: string; display_name: string }> | null,
  options?: {
    carries?: Array<{ label: string; carried_by_user_id: string }>;
    viewerId?: string | null;
  },
): WeeklyReview;
