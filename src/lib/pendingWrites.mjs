// @ts-check

const MAX_PENDING_WRITES = 100;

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

function isPendingWrite(value) {
  return Boolean(
    value &&
      typeof value === "object" &&
      typeof value.nonce === "string" &&
      value.nonce.length > 0 &&
      typeof value.text === "string" &&
      value.text.trim().length > 0 &&
      typeof value.createdAt === "string" &&
      Number.isFinite(Date.parse(value.createdAt)) &&
      typeof value.noticedBy === "string" &&
      value.noticedBy.length > 0 &&
      typeof value.color === "string" &&
      value.color.length > 0,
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
    return true;
  } catch {
    return false;
  }
}
