/**
 * Pure connection-reliability primitives for Noticed's realtime board.
 *
 * Kept free of I/O so `node --test` can exercise sleep/wake, dropped
 * websocket, duplicate-event, and convergence behaviour directly.
 */

const RESUBSCRIBE_STATUSES = new Set(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"]);

/** Should a Realtime subscription status trigger a re-subscribe attempt? */
export function shouldResubscribe(status) {
  return RESUBSCRIBE_STATUSES.has(status);
}

/** Exponential backoff with full jitter, capped. */
export function nextBackoffMs(attempt, baseMs = 1_000, capMs = 30_000) {
  const boundedAttempt = Math.max(0, Math.floor(attempt));
  const exponential = Math.min(capMs, baseMs * 2 ** boundedAttempt);
  return Math.floor(Math.random() * exponential);
}

/**
 * Writes that failed for transient reasons stay queued for a retry; writes
 * rejected by validation or permissions are surfaced immediately instead.
 */
export function isRetryableWriteError(message, status) {
  const numericStatus = Number(status);
  if (Number.isInteger(numericStatus) && numericStatus >= 100 && numericStatus <= 599) {
    return (
      numericStatus === 408 ||
      numericStatus === 425 ||
      numericStatus === 429 ||
      (numericStatus >= 500 && numericStatus <= 599)
    );
  }

  const text = String(message ?? "").toLowerCase();
  // No HTTP status means no response arrived — a transport failure. Browser
  // error text varies ("Load failed", "Connection reset", a bare TypeError
  // message), so a substring allowlist silently classified unknown ones as
  // PERMANENT and dropped captures. Classify by the missing status instead,
  // keeping a narrow escape for messages that can only mean validation.
  if (/invalid|validation|too long|required|must be|not allowed/.test(text)) return false;
  return true;
}

/**
 * How often the board polls while the household is actively using it.
 *
 * 20s is responsive: you capture something, your partner marks it done, and
 * the board keeps up. It is also, on a metered connection, three requests a
 * minute for as long as the tab is open — and this app lives on phones, where
 * every one of those is somebody's data.
 */
export const RESPONSIVE_POLL_MS = 20_000;

/**
 * A cheap fingerprint of what the board is showing.
 *
 * The server sends a fresh array every time, so comparing object identity
 * would claim something changed on every single poll and the board would
 * never settle down. Only the fields a person can actually see are included.
 */
export function itemsFingerprint(items) {
  const rows = Array.isArray(items) ? items : [];
  return rows
    .map((item) =>
      [
        item.id,
        item.text,
        item.resolved ? "1" : "0",
        item.resolved_at ?? "",
        item.retracted_at ?? "",
        item.carried_by_user_id ?? "",
        item.resolution_scope ?? "",
      ].join("~"),
    )
    .join("|");
}

/**
 * A validator for the board's item list.
 *
 * A strong ETag over the fingerprint: the same board always produces the same
 * tag, and a different board never does. The client sends it back as
 * `If-None-Match`, and the server answers "not modified" with no body at all.
 *
 * That is the whole answer to the cost of polling. A poll that finds nothing
 * used to cost a full copy of the household's board every twenty seconds; on a
 * metered connection that is somebody's data spent on a copy of a screen they
 * are not looking at. Now it costs an empty response.
 */
export function etagForItems(items) {
  return `"${fnv1a64(itemsFingerprint(items))}"`;
}

/**
 * Does the client's `If-None-Match` header already cover this ETag?
 *
 * The header is a list, and any one entry matching is enough. `*` matches
 * anything, which is what the specification says it means.
 */
export function etagMatches(ifNoneMatch, etag) {
  const header = String(ifNoneMatch ?? "").trim();
  if (!header) return false;
  if (header === "*") return true;
  return header.split(",").some((entry) => {
    const candidate = entry.trim().replace(/^W\//, "");
    const wanted = String(etag ?? "").replace(/^W\//, "");
    return candidate === wanted;
  });
}

/**
 * A 64-bit FNV-1a hash.
 *
 * Deterministic across runtimes and cheap enough to run on every poll. It is a
 * validator, not a security primitive: its job is to tell two different
 * boards apart, and 64 bits of FNV does that with room to spare.
 */
function fnv1a64(text) {
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * Decide when to poll next.
 *
 * The cadence does not stretch. An earlier version relaxed it to a minute
 * once the polls stopped finding anything, on the reasoning that a board
 * nobody is looking at has nothing to show. But this is a two-person board
 * and the thing it is for is the *other* person's activity: a person with the
 * board open in a background tab, waiting for their partner to capture
 * something, is looking at it in every sense that matters. Stretching the
 * interval there means their partner's capture can take a minute to appear,
 * and the product's own e2e suite holds the board to appearing within
 * twenty-five seconds.
 *
 * So the cost is paid in bytes instead of in latency: a poll that finds
 * nothing is answered with an empty response, and a hidden tab is not polled
 * at all. Both save nearly all of the data and neither makes the board slow.
 *
 * Pure, so the cadence can be reasoned about and tested without a browser, a
 * clock, or a server.
 *
 * @param {{ok: boolean, failureDelayMs?: number}} state
 * @returns {{delayMs: number}}
 */
export function nextPollPlan({ ok, failureDelayMs = 0 }) {
  if (!ok) return { delayMs: failureDelayMs };
  return { delayMs: RESPONSIVE_POLL_MS };
}

/**
 * Keep only the confirmed nonces whose optimistic row is still queued.
 *
 * A confirmed nonce exists to stop an optimistic row being drawn twice in
 * the moment between the server confirming a capture and the queue dropping
 * it. Once the write is gone the nonce can never match anything again, so
 * keeping it would grow the set for the life of the tab — one entry per
 * capture ever made. Pruning bounds it by the queue that is actually
 * outstanding.
 *
 * @param {Set<string>|Iterable<string>} confirmedNonces
 * @param {Array<{nonce?: string}>} pendingWrites
 * @returns {Set<string>}
 */
export function pruneConfirmedNonces(confirmedNonces, pendingWrites) {
  const confirmed =
    confirmedNonces instanceof Set ? confirmedNonces : new Set(confirmedNonces ?? []);
  const pending = Array.isArray(pendingWrites) ? pendingWrites : [];
  const outstanding = new Set(
    pending.map((entry) => entry && entry.nonce).filter(Boolean),
  );
  const kept = new Set();
  for (const nonce of confirmed) {
    if (outstanding.has(nonce)) kept.add(nonce);
  }
  return kept;
}

/**
 * Merge authoritative server rows with locally-pending optimistic creates.
 *
 * - Pending rows whose nonce the server already confirmed are dropped
 *   (the authoritative copy wins).
 * - Remaining pending rows render below the newest server row so the user
 *   always sees their unsaved capture.
 * - Output is deterministically ordered newest-first, so delayed, duplicated,
 *   or out-of-order events all converge to the same list.
 */
export function convergeItems(serverItems, pendingWrites, confirmedNonces = new Set()) {
  const serverRows = Array.isArray(serverItems) ? serverItems : [];
  const pending = Array.isArray(pendingWrites) ? pendingWrites : [];

  const livePending = pending.filter(
    (entry) => entry && !confirmedNonces.has(entry.nonce),
  );

  const merged = [
    ...serverRows,
    ...livePending.map((entry) => ({
      id: `pending:${entry.nonce}`,
      household_id: null,
      text: entry.text,
      noticed_by: entry.noticedBy,
      noticed_by_color: entry.color,
      created_by: null,
      created_at: entry.createdAt,
      resolved: false,
      resolved_by: null,
      resolved_by_user_id: null,
      resolved_at: null,
      pending: true,
    })),
  ];

  return merged.sort((a, b) => {
    const at = new Date(a.created_at).getTime();
    const bt = new Date(b.created_at).getTime();
    return bt - at;
  });
}

/**
 * Collapse duplicate, delayed, or out-of-order realtime events into at most
 * one refresh per coalescing window. Returns true when a refresh should run
 * for this event given what was already seen inside the window.
 */
export function createEventCoalescer(windowMs = 500) {
  let lastRefreshAt = 0;
  return function shouldRefresh(now = Date.now()) {
    if (now - lastRefreshAt >= windowMs) {
      lastRefreshAt = now;
      return true;
    }
    return false;
  };
}

/** A monotonic sequence detector for spotting out-of-order deliveries. */
export function createSequenceTracker() {
  let highestSeen = -1;
  return function classify(sequence) {
    if (sequence > highestSeen) {
      highestSeen = sequence;
      return "in-order";
    }
    return sequence === highestSeen ? "duplicate" : "out-of-order";
  };
}
