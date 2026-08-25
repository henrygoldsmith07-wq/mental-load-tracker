/**
 * Pure weekly-review computations for Noticed's "This week" panel.
 *
 * Everything here is derived on-device from the items the household already
 * loaded: no extra queries, no network, no persistence. Kept free of I/O so
 * `node --test` can exercise the arithmetic directly with a fixed clock.
 */

import { inferCategory } from "./categories.mjs";

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

/** Mirrors src/lib/date.ts (weeks start Sunday) without importing TS. */
function startOfWeekMs(date) {
  const d = startOfDay(date);
  d.setDate(d.getDate() - d.getDay());
  return d.getTime();
}

function isSameWeek(a, b) {
  return startOfWeekMs(a) === startOfWeekMs(b);
}

/**
 * Collapse capture text to a comparable form so repeats count as recurring
 * regardless of casing, spacing, or trailing punctuation.
 */
export function normalizeNoticedText(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?,;:"']+$/g, "");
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
  const weekStart = startOfWeekMs(now);

  const history = new Map();
  for (const item of list) {
    const key = normalizeNoticedText(item.text);
    const createdAt = new Date(item.created_at ?? 0).getTime();
    const entry = history.get(key);
    if (entry) {
      entry.count += 1;
      entry.firstSeen = Math.min(entry.firstSeen, createdAt);
    } else {
      history.set(key, { count: 1, firstSeen: createdAt });
    }
  }

  let noticed = 0;
  let resolved = 0;
  let recurring = 0;
  let stillOpen = 0;
  const themeCounts = new Map();

  for (const item of list) {
    if (isSameWeek(new Date(item.created_at ?? 0), now)) {
      noticed += 1;
      if (!item.resolved) stillOpen += 1;

      const key = normalizeNoticedText(item.text);
      const entry = history.get(key);
      if (entry && (entry.count > 1 || entry.firstSeen < weekStart)) {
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
      isSameWeek(new Date(item.resolved_at), now)
    ) {
      resolved += 1;
    }
  }

  const themes = Array.from(themeCounts.values()).sort(
    (a, b) => b.count - a.count || a.label.localeCompare(b.label),
  );

  return { noticed, resolved, recurring, stillOpen, themes };
}
