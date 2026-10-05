/**
 * One-tap re-capture of a responsibility the household already knows about.
 *
 * The brief for Noticed is that people should not have to manage the tool.
 * The most common thing a household ever does here is notice the SAME
 * recurring thing again — "bins", "the school form", "meal plan" — and the
 * product's whole value is remembering that it keeps coming back. Yet until
 * now, re-noticing meant retyping the thing from scratch every single time.
 *
 * That is the friction this module removes. When a responsibility has been
 * seen before and is plausibly due again, the capture bar offers it as a
 * single tap. It is still a capture — the same row, the same rhythm engine,
 * the same record — it simply does not make someone retype a string the app
 * already holds.
 *
 * It is not a schedule, not a reminder, and not a to-do list:
 *
 *   * Nothing is ever created automatically. A tap is a tap.
 *   * Nothing is due-dated or nagged; the chips are just options in a box.
 *   * A household that ignores every chip loses nothing.
 *   * The wording offered is the household's own most recent phrasing, from
 *     the rhythm engine's `representativeLabel` — never a rewritten
 *     instruction the product invented.
 *
 * Grouping and "is this the same thing again" come from the ONE shared
 * rhythm engine, so a chip can only ever appear for something the forecast,
 * the memory ritual and the weekly review already agree is a rhythm.
 *
 * A chip is additionally withheld when that responsibility is ALREADY sitting
 * open on the board. Without this the feature would manufacture the duplicate
 * rows it exists to prevent: notice "bins", tap the "bins" chip, and you have
 * two open rows for one job — which then inflates the unresolved-load count and
 * invites the review to raise the same thing twice.
 *
 * Free of I/O and React so `node --test` can exercise it with a fixed clock.
 */

import { buildRhythms, sameResponsibility } from "./rhythm.mjs";

/** Never offer more than this many taps, however much history exists. */
export const RECAPTURE_CHIP_LIMIT = 3;

/**
 * How stale a rhythm's last sighting may be before its tap is retired.
 *
 * A rhythm last seen months ago is not "due again", it is history. Requiring
 * it to have been seen at least twice also keeps a single mention from
 * haunting the capture bar forever.
 */
export const RECAPTURE_MIN_OCCURRENCES = 2;
export const RECAPTURE_MAX_DAYS_SINCE = 28;

const DAY_MS = 86_400_000;

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Which known responsibilities are worth a one-tap re-capture right now.
 *
 * Only rhythms that (a) the engine considers real — seen at least twice —
 * and (b) were seen recently enough to plausibly recur, qualify. The most
 * recently seen come first, so the tap nearest the box is the thing most
 * likely to be happening now.
 *
 * The caller supplies the household's own items; nothing is fetched, and
 * nothing here consults the network or storage.
 *
 * @param {Array<object>} items
 * @param {{now?: Date, limit?: number}} [options]
 * @returns {Array<{ id: string, label: string, occurrences: number, weeksSeen: number }>}
 */
export function recaptureSuggestions(items, options = {}) {
  const now =
    options.now instanceof Date && !Number.isNaN(options.now.getTime())
      ? options.now
      : new Date();
  const limit = Number.isFinite(options.limit)
    ? options.limit
    : RECAPTURE_CHIP_LIMIT;

  const rhythms = buildRhythms(items, {
    now,
    // Let the engine surface even two-sighting groups, then apply this
    // module's OWN recency bar below. The engine's minimum is about "is this
    // a rhythm"; this one is about "is it worth a tap today".
    minCaptures: RECAPTURE_MIN_OCCURRENCES,
  });

  const nowMs = now.getTime();

  // Anything already open on the board is, by definition, already noticed.
  // Using the engine's own matcher means "the same responsibility" cannot be
  // defined a second time here and drift from what the digest groups.
  const alreadyOpen = new Set(
    (items ?? [])
      .filter((item) => item && !item.resolved && !item.pending)
      .map((item) => String(item.text ?? ""))
      .filter(Boolean),
  );

  const suggestions = rhythms
    .filter((rhythm) => rhythm.occurrences >= RECAPTURE_MIN_OCCURRENCES)
    .map((rhythm) => {
      const lastSeen = validDate(rhythm.lastSeenAt);
      const daysSince = lastSeen ? Math.floor((nowMs - lastSeen.getTime()) / DAY_MS) : null;
      return {
        id: rhythm.id,
        label: rhythm.label,
        occurrences: rhythm.occurrences,
        weeksSeen: rhythm.weeksSeen,
        daysSinceLastSeen: daysSince,
        // A rhythm we cannot date, or one that has been quiet for weeks, is
        // not offered: suggesting a tap for something nobody has mentioned in
        // a month is nagging by another name.
        eligible: daysSince !== null && daysSince <= RECAPTURE_MAX_DAYS_SINCE,
        // Already on the board and not closed yet: nothing to re-notice.
        stillOpen: Array.from(alreadyOpen).some((text) =>
          sameResponsibility(rhythm.label, text),
        ),
      };
    })
    .filter((entry) => entry.eligible && !entry.stillOpen)
    .sort(
      (a, b) =>
        (a.daysSinceLastSeen ?? Infinity) - (b.daysSinceLastSeen ?? Infinity) ||
        b.occurrences - a.occurrences ||
        a.id.localeCompare(b.id),
    );

  return suggestions.slice(0, limit).map(({ id, label, occurrences, weeksSeen }) => ({
    id,
    label,
    occurrences,
    weeksSeen,
  }));
}