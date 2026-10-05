/**
 * Pure weekly-review computations for Noticed's "This week" panel.
 *
 * Everything here is derived on-device from the items the household already
 * loaded: no extra queries, no network, no persistence. Kept free of I/O so
 * `node --test` can exercise the arithmetic directly with a fixed clock.
 */

import { inferCategory } from "./categories.mjs";
import { indexRhythms, weekKeyOf } from "./rhythm.mjs";

/**
 * Collapse capture text to a comparable form so repeats count as recurring
 * regardless of casing, spacing, or trailing punctuation.
 *
 * Retained for display and for tests, but recurrence itself is decided by the
 * rhythm engine now: this exact-match key is a strict subset of what
 * sameResponsibility() accepts, so using it to answer "is this recurring?"
 * would make this panel disagree with the forecast and the memory ritual.
 */
export function normalizeNoticedText(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?,;:"']+$/g, "");
}

/** Which week a moment falls in, using the engine's own week boundary. */
export function noticedWeekKey(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : weekKeyOf(date);
}

/**
 * Summarize one week for the review panel.
 *
 * - noticed:   captures created during this week
 * - resolved:  items resolved during this week (whenever captured)
 * - recurring: this week's captures whose words repeat something already
 *              noticed — duplicated within the week or seen in earlier weeks
 * - stillOpen: this week's captures not yet resolved
 * - themes:    inferred categories over this week's captures, most frequent
 *              first; unlabeled captures are honestly absent
 *
 * @param {Array<{text: string, created_at: string, resolved?: boolean,
 *                 resolved_at?: string | null}>} items
 * @param {Date} [now]
 */
export function summarizeWeek(items, now = new Date()) {
  const list = Array.isArray(items) ? items : [];
  const weekKey = weekKeyOf(now);

  // Recurrence comes from the shared engine, so this panel cannot call two
  // captures one responsibility while the forecast calls them two. This used
  // to rebuild the capture-id → rhythm index inline, which is the exact body
  // the engine already exports as `indexRhythms`; a second copy of that index
  // would be free to drift from the engine's own grouping.
  const rhythmByCapture = indexRhythms(list, { now, minCaptures: 1 });

  let noticed = 0;
  let markedDone = 0;
  let recurring = 0;
  let stillOpen = 0;
  const themeCounts = new Map();

  for (const item of list) {
    if (weekKeyOf(item.created_at) === weekKey) {
      noticed += 1;
      if (!item.resolved) stillOpen += 1;

      // Recurring means "this responsibility already came back": it either has
      // been captured more than once, or was captured before this week.
      const rhythm = item?.id ? rhythmByCapture.get(String(item.id)) : null;
      if (rhythm && (rhythm.occurrences > 1 || rhythm.weeksSeen > 1)) {
        recurring += 1;
      }

      const category = inferCategory(item.text);
      if (category) {
        const current = themeCounts.get(category.id);
        themeCounts.set(category.id, {
          ...category,
          count: (current?.count ?? 0) + 1,
        });
      }
    }
    if (
      item.resolved &&
      item.resolved_at &&
      weekKeyOf(item.resolved_at) === weekKey
    ) {
      // "Marked done", never "resolved" or "handled": the record says who
      // marked it, not who did it.
      markedDone += 1;
    }
  }

  const themes = Array.from(themeCounts.values()).sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );

  return { noticed, resolved: markedDone, recurring, stillOpen, themes };
}
