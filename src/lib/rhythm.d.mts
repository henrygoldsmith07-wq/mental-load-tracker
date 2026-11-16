/**
 * Types for the shared rhythm engine.
 *
 * The engine itself is plain .mjs so it can be imported unchanged by the
 * node --test suites and by the client bundles. This declaration file gives
 * TypeScript its contract without duplicating any logic.
 */

export type RhythmPerson = {
  key: string;
  userId: string | null;
  name: string;
  color: string | null;
  count: number;
  enough?: boolean;
};

export type Rhythm = {
  id: string;
  label: string;
  engineVersion: string;
  occurrences: number;
  items: Array<Record<string, unknown>>;
  firstSeenAt: string;
  lastSeenAt: string;
  weeksSeen: number;
  weekKeys: string[];
  typicalWeekday: number;
  typicalWeekdayName: string;
  weekdayFocus: number;
  stillOpen: number;
  markedResolved: number;
  reopenedAfterDone: number;
  weeksBack: number;
  noticedBy: RhythmPerson[];
  markedResolvedBy: RhythmPerson[];
  confidence: number;
};

export type RhythmOptions = {
  now?: Date;
  windowDays?: number;
  minCaptures?: number;
};

export const RHYTHM_ENGINE_VERSION: string;
export const RHYTHM_MATCH_THRESHOLD: number;
export const RHYTHM_MIN_CAPTURES: number;
export const RHYTHM_DEFAULT_WINDOW_DAYS: number;

/** How far ahead of the reference clock a capture is still treated as "now". */
export const CLOCK_SKEW_TOLERANCE_MS: number;

export function sameResponsibility(left: string, right: string): boolean;
export function isRecognisableText(value: string): boolean;
export function representativeLabel(
  captures: Array<{ text?: string }> | null | undefined,
): string;
export function rhythmIdFor(label: string): string;
export function personKey(userId: string | null | undefined, name: string): string;
export function noticedIdentity(item: {
  noticed_by?: string;
  created_by?: string | null;
  noticed_by_color?: string | null;
}): RhythmPerson;
export function markedByIdentity(item: {
  noticed_by?: string;
  created_by?: string | null;
  resolved_by?: string | null;
  resolved_by_user_id?: string | null;
}): RhythmPerson;
export function weekKeyOf(value: string | number | Date): string;
export function dateKey(value: string | number | Date): string;
export function startOfDayLocal(value: string | number | Date): Date;
export function weekdayName(dayIndex: number): string;
export function buildRhythms(
  items: Array<Record<string, unknown>> | null | undefined,
  options?: RhythmOptions,
): Rhythm[];
export function indexRhythms(
  items: Array<Record<string, unknown>> | null | undefined,
  options?: RhythmOptions,
): Map<string, Rhythm>;
export function balanceFromShares(topShare: number, peopleCount?: number): number;
