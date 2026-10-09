/**
 * Hand-written declarations for `reviewProgress.mjs`.
 *
 * See the module header for why this is local-only state.
 */

export type ReviewProgressEntry = {
  openedAt?: string;
  finishedAt?: string;
};

export type ReviewProgress = Record<string, ReviewProgressEntry>;

export function reviewProgressStorageKey(householdId: string, userId: string): string;
export function reviewWeekKey(now?: Date): string;
export function readReviewProgress(
  storage: Pick<Storage, "getItem">,
  storageKey?: string,
): ReviewProgress;
export function isWeekFinished(progress: ReviewProgress | null | undefined, now?: Date): boolean;
export function isWeekOpen(progress: ReviewProgress | null | undefined, now?: Date): boolean;
export function openReview(
  storage: Pick<Storage, "getItem" | "setItem">,
  now?: Date,
  storageKey?: string,
): ReviewProgress;
export function finishReview(
  storage: Pick<Storage, "getItem" | "setItem">,
  now?: Date,
  storageKey?: string,
): ReviewProgress;
export function pruneReviewProgress(
  progress: ReviewProgress | null | undefined,
  now?: Date,
  keepWeeks?: number,
): ReviewProgress;
