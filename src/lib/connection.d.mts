/**
 * Hand-written declarations for `connection.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single
 * implementation rather than two hand-maintained descriptions of it.
 * `items.ts` builds the whole board's polling and optimistic-write state on
 * these functions, so the contract they return was previously inferred from
 * the JavaScript source rather than stated.
 *
 * Pending rows are deliberately a looser shape than `types.ts`'s `Item`: the
 * synthesised optimistic row carries only the fields the board actually
 * renders, and `convergeItems` stamps `household_id: null` and
 * `created_by: null` on it, which the real row type forbids.
 */

import type { Item } from "./types";

/** The smallest shape a queued offline capture carries. */
export type PendingWriteLike = {
  nonce: string | undefined;
  text: string;
  createdAt: string;
  noticedBy: string;
  color: string;
};

export const RESPONSIVE_POLL_MS: number;

export function shouldResubscribe(status: string): boolean;

/** Exponential backoff with full jitter, capped. */
export function nextBackoffMs(attempt: number, baseMs?: number, capMs?: number): number;

/**
 * Writes that failed for transient reasons stay queued for a retry; writes
 * rejected by validation or permissions are surfaced immediately instead.
 */
export function isRetryableWriteError(message: unknown, status?: unknown): boolean;

export function itemsFingerprint(items: Array<Item> | null | undefined): string;

export function etagForItems(items: Array<Item> | null | undefined): string;

export function etagMatches(ifNoneMatch: unknown, etag: unknown): boolean;

export function nextPollPlan(state: { ok: boolean; failureDelayMs?: number }): {
  delayMs: number;
};

export function pruneConfirmedNonces(
  confirmedNonces: Set<string> | Iterable<string> | null | undefined,
  pendingWrites: Array<PendingWriteLike> | null | undefined,
): Set<string>;

export function convergeItems(
  serverItems: Array<Item> | null | undefined,
  pendingWrites: Array<PendingWriteLike> | null | undefined,
  confirmedNonces?: Iterable<string>,
): Array<Item>;

/**
 * Collapse duplicate, delayed, or out-of-order realtime events into at most
 * one refresh per coalescing window. Returns true when a refresh should run
 * for this event given what was already seen inside the window.
 */
export function createEventCoalescer(
  windowMs?: number,
): (now?: number) => boolean;

/** A monotonic sequence detector for spotting out-of-order deliveries. */
export function createSequenceTracker(): (
  sequence: number,
) => "in-order" | "duplicate" | "out-of-order";
