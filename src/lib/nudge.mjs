/**
 * Whether the activation nudge has been declined, and when.
 *
 * The nudge is the one panel that tells a household of one that the product is
 * waiting for a second person. It says it once, above the board, and stops
 * saying it the moment a second person arrives.
 *
 * "Not now" used to be a `useState` and nothing else, so the promise lasted
 * exactly as long as the page: the panel was back on the next reload, which
 * is the same as never having offered the choice at all. A person who says
 * "not now" and finds the same panel in front of them tomorrow has been told
 * their answer did not count.
 *
 * So the decline is remembered — per household, because a new household is a
 * new situation, and the nudge is exactly what a new household needs to hear.
 *
 * It is remembered for a fortnight rather than forever, because "not now" is
 * not "never". The panel is also the product's only signal that it is waiting
 * for a second person, and a household that is ready in three weeks should
 * not have to find the invitation in a disclosure at the bottom of the page.
 * A fortnight is long enough that the answer is not asked every morning, and
 * short enough that somebody who changes their mind hears about it again.
 *
 * Local to the device, like the review's progress: this is about what this
 * screen has already said to this person, not a fact about the household.
 * The invitation itself is in "Household and settings" either way, so nothing
 * is ever trapped.
 */

const KEY = "noticed.nudge-dismissal.v1";

/** How long a decline is remembered, in days. */
export const NUDGE_DISMISSAL_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

export function nudgeDismissalStorageKey(householdId) {
  return `${KEY}:${encodeURIComponent(String(householdId))}`;
}

/**
 * When the nudge was declined, as a timestamp, or null if it was not.
 *
 * A corrupt or hostile record reads as "not declined" rather than throwing:
 * a panel that cannot be shown is worse than a panel that is shown once too
 * often.
 */
export function readNudgeDismissal(storage, storageKey) {
  try {
    const parsed = JSON.parse(storage.getItem(storageKey) ?? "null");
    if (!parsed || typeof parsed !== "object") return null;
    const at = typeof parsed.dismissedAt === "string" ? Date.parse(parsed.dismissedAt) : Number.NaN;
    return Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/**
 * Record the decline.
 *
 * If storage is unavailable — private mode, quota, a locked-down browser —
 * the promise simply cannot be kept, and the nudge comes back. That is a
 * smaller failure than a panel that hides itself and cannot be found again.
 */
export function dismissNudge(storage, storageKey, now = new Date()) {
  try {
    storage.setItem(storageKey, JSON.stringify({ dismissedAt: new Date(now).toISOString() }));
  } catch {
    // Nothing to do: the nudge returns, and the invitation is still in
    // "Household and settings" either way.
  }
}

/**
 * Is the nudge still declined?
 *
 * A clock that has gone backwards — the record says "declined in the future"
 * — is treated as not declined, so the panel is shown rather than lost.
 */
export function isNudgeDismissed(dismissedAt, now = new Date()) {
  if (dismissedAt === null || dismissedAt === undefined) return false;
  const elapsed = new Date(now).getTime() - dismissedAt;
  return elapsed >= 0 && elapsed < NUDGE_DISMISSAL_DAYS * DAY_MS;
}
