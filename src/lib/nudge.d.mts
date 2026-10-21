/**
 * Hand-written declarations for `nudge.mjs`.
 *
 * See the module header for why the decline is remembered, and for how long.
 */

export const NUDGE_DISMISSAL_DAYS: number;

export function nudgeDismissalStorageKey(householdId: string): string;
export function readNudgeDismissal(
  storage: Pick<Storage, "getItem">,
  storageKey: string,
): number | null;
export function dismissNudge(
  storage: Pick<Storage, "setItem">,
  storageKey: string,
  now?: Date,
): void;
export function isNudgeDismissed(dismissedAt: number | null | undefined, now?: Date): boolean;
