/**
 * Types for the responsibility model.
 *
 * The module itself is plain .mjs so it is importable unchanged by the
 * node --test suites and by the client bundles. This file states the
 * contract and duplicates no logic.
 *
 * Note there is no setter here and no parameter anywhere that names a member
 * to put a responsibility on. That absence is the feature — see the module
 * header in `responsibilities.mjs`.
 */

export const RESPONSIBILITY_MIN_SIGHTINGS: number;
export const RESPONSIBILITY_MAX_DAYS_SINCE: number;
export const DRIFT_MIN_WEEKS: number;
export const DRIFT_NOTICING_SHARE: number;
export const DRIFT_PREVIEW_LIMIT: number;

export type ResponsibilityCarry = {
  label: string;
  carried_by_user_id: string;
  carried_at?: string | null;
};

export type Responsibility = {
  id: string;
  label: string;
  sightings: number;
  weeksSeen: number;
  lastSeenAt: string;
  items: Array<object>;
};

export function withResponsibilityCarries<T extends object>(
  items: Array<T> | null | undefined,
  carries: Array<ResponsibilityCarry> | null | undefined,
): Array<T & { responsibility_carried_by?: string; responsibility_carried_at?: string | null }>;

export function buildResponsibilities(
  items: Array<object> | null | undefined,
  options?: { now?: Date; minSightings?: number },
): Array<Responsibility>;

export type DriftObservation = {
  id: string;
  label: string;
  sightings: number;
  weeksSeen: number;
  lastSeenAt: string | null;
  noticedMostlyBy: { key: string; userId: string; name: string };
  noticedShare: number;
  alsoNoticedBy: Array<string>;
  noticedCount: number;
};

export function detectDrift(
  items: Array<object> | null | undefined,
  carries: Array<ResponsibilityCarry> | null | undefined,
  options?: { now?: Date; members?: Array<unknown>; minWeeks?: number },
): { observations: Array<DriftObservation>; hasAnything: boolean };

export function describeDrift(observation: DriftObservation): string;