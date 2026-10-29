/**
 * Hand-written declarations for `pendingWrites.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single
 * implementation rather than two hand-maintained descriptions of it.
 */

/** One queued offline capture, exactly as it is persisted. */
export type PendingWrite = {
  nonce: string;
  text: string;
  createdAt: string;
  noticedBy: string;
  color: string;
};

/** The slice of browser storage the queue needs. */
export type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

export const MAX_PENDING_WRITES: number;

/** Per-account, per-household key, so shared browsers keep queues isolated. */
export function pendingWritesKey(userId: string, householdId: string): string;

/**
 * Read and validate a durable queue. Corrupt payloads are removed instead of
 * repeatedly breaking capture recovery.
 */
export function loadPendingWrites(
  storage: StorageLike,
  key: string,
): Array<PendingWrite>;

/**
 * Persist the queue after every mutation. The cap keeps the NEWEST entries,
 * not the oldest — losing what is still in someone's head is the failure this
 * queue exists to prevent. Returns false when storage would not take the
 * write, so the caller can say the queue is not durable.
 */
export function savePendingWrites(
  storage: StorageLike,
  key: string,
  entries: Array<PendingWrite>,
): boolean;
