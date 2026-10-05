/**
 * Types for the longitudinal notice/do balance.
 *
 * The module is plain .mjs so `node --test` and the client bundles share one
 * implementation. This file states the contract and duplicates no logic.
 */

export const LONGITUDINAL_WEEKS: number;
export const LONGITUDINAL_MIN_WEEKS: number;
export const BALANCE_MOVE_DELTA: number;
export const WEEK_MIN_CAPTURES: number;
export const CLAIM_TIERS: ReadonlyArray<"measure" | "observe" | "offer">;

/**
 * How much of a claim the reader has to take on trust. Ascending:
 * arithmetic, then arithmetic plus a stated method, then a possibility.
 */
export type ClaimTier = "measure" | "observe" | "offer";

export type BalanceFact = {
  id: string;
  tier: "measure";
  label: string;
  value: number;
  detail: string;
};

export type BalanceObservation = {
  id: string;
  tier: "observe";
  label: string;
  /** How this comparison was computed. Part of the claim, not a footnote. */
  method: string;
  moved: { direction?: string; from: number; to: number; unit?: string };
  sharePhrase?: string;
};

export type BalanceOffer = {
  id: string;
  tier: "offer";
  /** The observation this rests on. An offer never exists without one. */
  because: string;
  question: string;
};

export type BalanceWeek = {
  key: string;
  label: string;
  captured: number;
  markedDone: number;
  handedOver: number;
  open: number;
  people: Array<{ name: string; userId: string; count: number }>;
  topShare: number;
  balance: number;
};

export type NoticeBalance = {
  facts: BalanceFact[];
  observations: BalanceObservation[];
  offers: BalanceOffer[];
  weeks: BalanceWeek[];
  hasEnoughHistory: boolean;
};

export function buildNoticeBalance(
  items: Array<object> | null | undefined,
  options?: { now?: Date; weeks?: number; attribution?: object },
): NoticeBalance;

export function sharePhrase(share: number): string;

export function describeNoticeBalance(
  balance: NoticeBalance,
  options?: { firstName?: string | null },
): { measure: string | null; observe: string | null; offer: string | null };