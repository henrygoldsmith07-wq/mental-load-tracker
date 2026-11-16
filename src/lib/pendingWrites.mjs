// @ts-check

export const MAX_PENDING_WRITES = 100;

/**
 * @typedef {{
 *   nonce: string;
 *   text: string;
 *   createdAt: string;
 *   noticedBy: string;
 *   color: string;
 * }} PendingWrite
 */

/**
 * @typedef {{
 *   getItem: (key: string) => string | null;
 *   setItem: (key: string, value: string) => void;
 *   removeItem: (key: string) => void;
 * }} StorageLike
 */

/**
 * @param {unknown} value
 * @returns {value is PendingWrite}
 */
function isPendingWrite(value) {
  if (!value || typeof value !== "object") return false;
  const candidate = /** @type {Record<string, unknown>} */ (value);

  return Boolean(
    typeof candidate.nonce === "string" &&
      candidate.nonce.length > 0 &&
      typeof candidate.text === "string" &&
      candidate.text.trim().length > 0 &&
      typeof candidate.createdAt === "string" &&
      Number.isFinite(Date.parse(candidate.createdAt)) &&
      typeof candidate.noticedBy === "string" &&
      candidate.noticedBy.length > 0 &&
      typeof candidate.color === "string" &&
      candidate.color.length > 0,
  );
}

/**
 * Keep queues isolated between accounts and households on shared browsers.
 *
 * @param {string} userId
 * @param {string} householdId
 */
export function pendingWritesKey(userId, householdId) {
  return `noticed.pending-writes.v1:${encodeURIComponent(userId)}:${encodeURIComponent(householdId)}`;
}

/**
 * Read and validate a durable queue. Corrupt payloads are removed instead of
 * repeatedly breaking capture recovery.
 *
 * @param {StorageLike} storage
 * @param {string} key
 * @returns {PendingWrite[]}
 */
export function loadPendingWrites(storage, key) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      storage.removeItem(key);
      return [];
    }

    // Keep the NEWEST entries, matching savePendingWrites. Taking the oldest
    // slice here would restore exactly the captures the cap was meant to keep.
    const valid = parsed.filter(isPendingWrite).slice(-MAX_PENDING_WRITES);
    if (valid.length !== parsed.length) {
      if (valid.length) {
        storage.setItem(key, JSON.stringify(valid));
      } else {
        storage.removeItem(key);
      }
    }
    return valid;
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // Storage can be unavailable in hardened/private browser contexts.
    }
    return [];
  }
}

/**
 * Persist the queue after every mutation. The in-memory queue remains usable
 * when browser storage is unavailable.
 *
 * The cap keeps the NEWEST entries, not the oldest. It previously did the
 * opposite, which dropped exactly the wrong capture: someone offline who had
 * just noticed something was the newest write, and it was the one thrown away
 * while a week-old entry survived. Losing what is still in someone's head is
 * the failure this queue exists to prevent.
 *
 * @param {StorageLike} storage
 * @param {string} key
 * @param {PendingWrite[]} entries
 */
export function savePendingWrites(storage, key, entries) {
  try {
    const bounded = entries.slice(-MAX_PENDING_WRITES);
    if (bounded.length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(bounded));
    }
    return bounded.length === entries.length;
  } catch {
    return false;
  }
}
