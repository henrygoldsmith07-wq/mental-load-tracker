/**
 * Whether this week's review has been opened and finished, remembered across
 * reloads.
 *
 * The review is the product, and it is a ritual: you sit down with it, work
 * down seven steps, and reach the end. Before this, that whole state lived in
 * one `useState` — so a reload mid-review dropped you back at the entry button
 * with your place lost, and a week you had already finished looked exactly like
 * one you had never started. A ritual that forgets you finished it is one you
 * stop doing, and the "Done with this week" button was, in effect, decorative.
 *
 * The state is deliberately tiny and local, for the same reason the pulse is:
 * it is about this device's experience of the review, not a fact about the
 * household. Nothing here is synced, and no answer or content is stored — only
 * the week key and two timestamps.
 *
 * Kept pure over an injected storage so `node --test` can exercise it.
 */

const KEY = "noticed.review-progress.v1";

export function reviewProgressStorageKey(householdId, userId) {
  return `${KEY}:${encodeURIComponent(String(householdId))}:${encodeURIComponent(String(userId))}`;
}

function startOfWeek(now) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

/**
 * Stable week key matching the app's Sunday-start weeks, in local calendar
 * time. Formatted from local components so a UTC+ zone never mislabels the
 * week by one day across a daylight-saving shift.
 *
 * Intentionally the same shape as `reviewPulse.mjs`'s `weekKey`. Both key on
 * local Sunday; neither may drift, or the pulse and the progress record would
 * disagree about which week a person is in.
 */
export function reviewWeekKey(now = new Date()) {
  const d = startOfWeek(now);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function readReviewProgress(storage, storageKey = KEY) {
  try {
    const parsed = JSON.parse(storage.getItem(storageKey) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function writeAll(storage, value, storageKey = KEY) {
  try {
    storage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Storage unavailable (private mode, quota) — the review still works, it
    // just cannot remember where you were.
  }
}

/**
 * Was this week's review finished?
 *
 * A finished week stays finished. Re-opening it deliberately is allowed via
 * `openReview`, so this is a default, not a lock.
 */
export function isWeekFinished(progress, now = new Date()) {
  const entry = progress?.[reviewWeekKey(now)];
  return Boolean(entry?.finishedAt);
}

/** Has this week's review been opened (and so should render expanded)? */
export function isWeekOpen(progress, now = new Date()) {
  const entry = progress?.[reviewWeekKey(now)];
  if (!entry) return false;
  // A finished week collapses back to the entry point, but keeps its record.
  return Boolean(entry.openedAt) && !entry.finishedAt;
}

export function openReview(storage, now = new Date(), storageKey = KEY) {
  const progress = readReviewProgress(storage, storageKey);
  const week = reviewWeekKey(now);
  const existing = progress[week] ?? {};
  progress[week] = {
    ...existing,
    openedAt: existing.openedAt ?? new Date(now).toISOString(),
    // Re-opening a finished week is an explicit act, so clear the finish and
    // let them work through it again. Without this, "reopen" would be a button
    // that visibly does nothing.
    finishedAt: undefined,
  };
  writeAll(storage, progress, storageKey);
  return progress;
}

export function finishReview(storage, now = new Date(), storageKey = KEY) {
  const progress = readReviewProgress(storage, storageKey);
  const week = reviewWeekKey(now);
  const existing = progress[week] ?? {};
  progress[week] = {
    ...existing,
    openedAt: existing.openedAt ?? new Date(now).toISOString(),
    finishedAt: new Date(now).toISOString(),
  };
  writeAll(storage, progress, storageKey);
  return progress;
}

/**
 * Keep the record bounded. This is one small entry per week and a household
 * reviews for years, so drop anything older than a year — the pulse keeps the
 * long-run history that matters, and this is only "where was I".
 */
export function pruneReviewProgress(progress, now = new Date(), keepWeeks = 52) {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - keepWeeks * 7);
  const floor = reviewWeekKey(cutoff);
  const kept = {};
  for (const [week, entry] of Object.entries(progress ?? {})) {
    // Week keys are YYYY-MM-DD, so lexical comparison is chronological.
    if (week >= floor) kept[week] = entry;
  }
  return kept;
}
