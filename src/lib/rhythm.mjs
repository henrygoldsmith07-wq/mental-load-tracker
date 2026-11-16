/**
 * One household-rhythm engine.
 *
 * Every recurring-responsibility surface in Noticed — the weekly digest, the
 * invisible-work memory, the quiet forecast, the monthly patterns, and
 * anything added later — asks the same question: "are these two captures the
 * same thing coming back?" Before this module each surface answered that
 * question for itself, with two different matchers, so two captures could be
 * one responsibility in the forecast and two unrelated one-offs in the weekly
 * digest. That contradiction is what this file removes.
 *
 * There is exactly ONE identity rule, `sameResponsibility()`, and every
 * surface groups through `buildRhythms()`. Surfaces may still apply different
 * confidence floors on top of a rhythm (the forecast needs three separate
 * weeks, the memory ritual needs two), but they can never disagree about
 * whether two captures belong together.
 *
 * Properties this engine is required to keep:
 *
 *   deterministic  input order never changes grouping, label, id or ordering
 *   explainable    every number below is a count you can point at
 *   local/private  pure text matching: no network, no model, no storage
 *   conservative   weak evidence produces no rhythm, never a shaky one
 *   testable       no I/O, so a fixed clock exercises it directly
 */

import {
  TOPIC_MATCH_THRESHOLD,
  topicSimilarity,
  topicTokens,
} from "./textSimilarity.mjs";

/**
 * Bump when grouping, labelling or counting changes in a way that would make
 * two surfaces read the same household history differently. Stamped onto
 * research observations so a record remembers which engine produced it.
 */
export const RHYTHM_ENGINE_VERSION = "rhythm-v1";

/**
 * The single identity threshold. Two captures are the same recurring
 * responsibility when their shared topic words reach this. It is the
 * established conservative value the memory and forecast surfaces already
 * used, so unifying them changes no previously-correct grouping.
 *
 * Re-exported rather than restated: the matcher owns the number, so there is
 * exactly one place in the repository where it is written down.
 */
export const RHYTHM_MATCH_THRESHOLD = TOPIC_MATCH_THRESHOLD;

/** A rhythm needs this many captures before it is a rhythm at all. */
export const RHYTHM_MIN_CAPTURES = 2;

/** Default look-back: long enough for a monthly rhythm, short enough to stay current. */
export const RHYTHM_DEFAULT_WINDOW_DAYS = 120;

/**
 * How far ahead of the reference clock a capture may be dated before it is
 * treated as real clock skew rather than simply "now". A row stamped a few
 * milliseconds before a later render's clock is ordinary, not a bad record;
 * dropping it made whole panels contradict the board that showed it. This
 * lives here so every reader of a household history — load, rhythms,
 * longitudinal, forecast — uses the one value.
 *
 * Re-exported by `loadState.mjs`, which has always owned the public name.
 */
export const CLOCK_SKEW_TOLERANCE_MS = 5 * 60_000;

const DAY_MS = 86_400_000;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/**
 * The one rule. Exact wording and near-identical wording both land here, so a
 * surface can never treat "Bins rota needs sorting!" and "bins rota needs
 * sorting" as different responsibilities while another surface merges them.
 *
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
export function sameResponsibility(left, right) {
  return topicSimilarity(left, right) >= RHYTHM_MATCH_THRESHOLD;
}

/**
 * Text the matcher can actually reason about. Captures that reduce to nothing
 * (punctuation only, or only stop-words) are never forced into a rhythm.
 *
 * @param {string} value
 * @returns {boolean}
 */
export function isRecognisableText(value) {
  return topicTokens(value).length > 0;
}

/**
 * The wording a household is most likely to recognise as this rhythm.
 *
 * Preference order, all of it deterministic:
 *   1. the exact phrase captured most often;
 *   2. then the most RECENT of those, because that is the phrasing the
 *      household is using right now and the one it will recognise;
 *   3. then the shortest, which prefers full sentences over fragments;
 *   4. then alphabetical, so the choice never depends on input order.
 *
 * Recency was added deliberately: with only frequency and length, a rhythm
 * whose captures all appear once got labelled by whichever phrase happened to
 * be shortest, which could surface a one-off ("... exam week") as the name of
 * something that keeps recurring.
 *
 * @param {Array<{text?: string, created_at?: string}>} captures
 * @returns {string}
 */
export function representativeLabel(captures) {
  const counts = new Map();
  const latestAt = new Map();
  for (const capture of captures ?? []) {
    const text = String(capture?.text ?? "").trim().replace(/\s+/g, " ");
    if (!text) continue;
    counts.set(text, (counts.get(text) ?? 0) + 1);
    const at = Date.parse(String(capture?.created_at ?? ""));
    const previous = latestAt.get(text);
    if (!Number.isNaN(at) && (previous === undefined || at > previous)) {
      latestAt.set(text, at);
    }
  }
  const best = [...counts.entries()].sort(
    (a, b) =>
      b[1] - a[1] ||
      (latestAt.get(b[0]) ?? -Infinity) - (latestAt.get(a[0]) ?? -Infinity) ||
      a[0].length - b[0].length ||
      a[0].localeCompare(b[0]),
  )[0];
  return best?.[0] ?? String(captures?.[0]?.text ?? "").trim();
}

/**
 * A stable id for a rhythm, derived from its canonical topic words so the same
 * responsibility keeps the same identity across reloads, devices and exports.
 *
 * @param {string} label
 * @returns {string}
 */
export function rhythmIdFor(label) {
  return topicTokens(label).join("-") || "quiet-rhythm";
}

/** Stable per-person key. Stable user ids keep same-name members apart. */
export function personKey(userId, name) {
  return userId ? `user:${userId}` : `legacy:${name}`;
}

/**
 * Who CAPTURED an item. A stored fact, not an inference.
 *
 * @param {object} item
 * @returns {{key: string, userId: string | null, name: string, color: string | null}}
 */
export function noticedIdentity(item) {
  const name = String(item?.noticed_by ?? "Someone");
  const userId =
    typeof item?.created_by === "string" && item.created_by ? item.created_by : null;
  return {
    key: personKey(userId, name),
    userId,
    name,
    color: item?.noticed_by_color ?? null,
  };
}

/**
 * Who MARKED an item done. Also a stored fact — and deliberately NOT the same
 * thing as who did the work, which is why the two are named differently
 * everywhere in the product.
 *
 * @param {object} item
 * @returns {{key: string, userId: string | null, name: string}}
 */
export function markedByIdentity(item) {
  const noticed = noticedIdentity(item);
  const name = String(item?.resolved_by ?? noticed.name);
  const explicit =
    typeof item?.resolved_by_user_id === "string" && item.resolved_by_user_id
      ? item.resolved_by_user_id
      : null;
  // Legacy/imported rows may carry a resolver name with no resolver id. When
  // the resolver name still matches the noticer, keep the known creator id
  // rather than inventing a hand-off between two people.
  const userId = explicit ?? (name === noticed.name ? noticed.userId : null);
  return { key: personKey(userId, name), userId, name };
}

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

/** A local calendar date key. Never a UTC instant: week boundaries here are local. */
export function dateKey(value) {
  const date = startOfDay(value);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** @param {string|number|Date} value @returns {Date} */
export function startOfDayLocal(value) {
  return startOfDay(value);
}

/** Weeks start on Sunday, matching every other surface in the product. */
export function weekKeyOf(value) {
  const date = startOfDay(value);
  date.setDate(date.getDate() - date.getDay());
  return dateKey(date);
}

/**
 * A weekday name for a 0-6 day index.
 *
 * Anything that is not a real day index returns null rather than silently
 * becoming Sunday. A rhythm with no weekday evidence should read as "unknown",
 * not as a confident claim that something always happens on Sundays.
 *
 * @param {unknown} dayIndex
 * @returns {string | null}
 */
export function weekdayName(dayIndex) {
  if (!Number.isInteger(dayIndex)) return null;
  return WEEKDAY_NAMES[((dayIndex % 7) + 7) % 7] ?? null;
}

/**
 * Group captures into rhythms through the single identity rule.
 *
 * The input is sorted before clustering, so two callers holding the same
 * household history in a different order produce identical output.
 *
 * @param {Array<object>} items captures (pending rows, rows without a valid
 *   creation date, and future-dated rows are ignored)
 * @param {{now?: Date, windowDays?: number, minCaptures?: number}} [options]
 * @returns {Array<object>} rhythms, most-recently-seen first
 */
export function buildRhythms(items, options = {}) {
  const now =
    options.now instanceof Date && !Number.isNaN(options.now.getTime())
      ? options.now
      : new Date();
  const windowDays = Number.isFinite(options.windowDays)
    ? options.windowDays
    : RHYTHM_DEFAULT_WINDOW_DAYS;
  const minCaptures = Number.isFinite(options.minCaptures)
    ? options.minCaptures
    : RHYTHM_MIN_CAPTURES;
  const nowMs = now.getTime();
  const oldestMs = nowMs - windowDays * DAY_MS;

  const captures = (Array.isArray(items) ? items : [])
    .filter((item) => item && !item.pending)
    .map((item) => ({ item, date: validDate(item?.created_at) }))
    .filter((entry) => entry.date !== null)
    .filter(({ date }) => date.getTime() <= nowMs + CLOCK_SKEW_TOLERANCE_MS)
    .filter(({ date }) => date.getTime() >= oldestMs)
    .filter(({ item }) => isRecognisableText(item.text))
    .sort((a, b) => {
      const delta = a.date.getTime() - b.date.getTime();
      if (delta !== 0) return delta;
      return String(a.item.id ?? "").localeCompare(String(b.item.id ?? ""));
    });

  const groups = [];
  for (const entry of captures) {
    const text = String(entry.item.text ?? "");
    let best = null;
    let bestScore = 0;
    for (const group of groups) {
      const score = topicSimilarity(text, group.representative);
      if (score > bestScore) {
        best = group;
        bestScore = score;
      }
    }
    if (best && bestScore >= RHYTHM_MATCH_THRESHOLD) best.entries.push(entry);
    else groups.push({ representative: text, entries: [entry] });
  }

  return groups
    .map((group) => summariseRhythm(group.entries, now))
    .filter((rhythm) => rhythm.occurrences >= minCaptures)
    .sort(
      (a, b) =>
        b.lastSeenAt.localeCompare(a.lastSeenAt) ||
        b.occurrences - a.occurrences ||
        a.id.localeCompare(b.id),
    );
}

function summariseRhythm(entries, now) {
  const items = entries.map((entry) => entry.item);
  const dates = entries.map((entry) => entry.date);
  const label = representativeLabel(items);

  const weeks = new Set(dates.map((date) => weekKeyOf(date)));
  const weekdayCounts = new Map();
  for (const date of dates) {
    weekdayCounts.set(date.getDay(), (weekdayCounts.get(date.getDay()) ?? 0) + 1);
  }
  // NOTE the [0]: sort() returns a list of [day, count] tuples, so the tuple
  // has to be unwrapped before it is destructured. Without it the first
  // variable binds to the whole tuple and every ratio below becomes NaN —
  // which is silently invisible because NaN.toFixed() is just "NaN".
  const [typicalWeekday, typicalWeekdayCount] =
    [...weekdayCounts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0] ?? [null, 0];

  const byPerson = new Map();
  for (const item of items) {
    const person = noticedIdentity(item);
    const entry = byPerson.get(person.key) ?? { ...person, count: 0 };
    entry.count += 1;
    entry.name = person.name;
    entry.color = person.color ?? entry.color;
    byPerson.set(person.key, entry);
  }

  const markedResolved = items.filter((item) => item.resolved);
  const markedBy = new Map();
  for (const item of markedResolved) {
    const person = markedByIdentity(item);
    const entry = markedBy.get(person.key) ?? { ...person, count: 0 };
    entry.count += 1;
    entry.name = person.name;
    markedBy.set(person.key, entry);
  }

  // A rhythm "bounces" when a capture was marked done and the same
  // responsibility had to be captured again afterwards.
  let reopenedAfterDone = 0;
  for (let i = 1; i < entries.length; i += 1) {
    const previous = entries[i - 1];
    const previousResolvedAt = validDate(previous.item.resolved_at);
    if (
      previous.item.resolved &&
      previousResolvedAt &&
      previousResolvedAt.getTime() <= entries[i].date.getTime()
    ) {
      reopenedAfterDone += 1;
    }
  }

  const firstSeenMs = Math.min(...dates.map((date) => date.getTime()));
  const lastSeenMs = Math.max(...dates.map((date) => date.getTime()));
  const occurrences = entries.length;

  // Explainable and monotone: more captures, spread over more separate weeks,
  // landing on one weekday. Display-only; no product claim is gated on it.
  // Every ratio is guarded by a non-zero denominator. A rhythm with no
  // dates cannot exist, but a rhythm whose weekday counts were all zero could
  // produce NaN, and NaN silently renders as the string "NaN" rather than
  // failing — so the invariant is asserted here, not hoped for.
  const share = (count, total) => (total > 0 ? count / total : 0);
  const weekdayFocus = Number(share(typicalWeekdayCount, occurrences).toFixed(2));
  const confidence = Number(
    (
      0.35 * Math.min(1, weeks.size / 3) +
      0.35 * share(typicalWeekdayCount, occurrences) +
      0.3 * Math.min(1, occurrences / 6)
    ).toFixed(2),
  );
  if (!Number.isFinite(weekdayFocus) || !Number.isFinite(confidence)) {
    throw new Error("rhythm engine produced a non-finite score");
  }

  return {
    id: rhythmIdFor(label),
    label,
    engineVersion: RHYTHM_ENGINE_VERSION,
    occurrences,
    items,
    firstSeenAt: new Date(firstSeenMs).toISOString(),
    lastSeenAt: new Date(lastSeenMs).toISOString(),
    weeksSeen: weeks.size,
    weekKeys: [...weeks].sort(),
    typicalWeekday,
    typicalWeekdayName: weekdayName(typicalWeekday),
    weekdayFocus,
    stillOpen: items.filter((item) => !item.resolved).length,
    markedResolved: markedResolved.length,
    reopenedAfterDone,
    weeksBack: Math.max(1, Math.round((now.getTime() - firstSeenMs) / (7 * DAY_MS))),
    noticedBy: [...byPerson.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
    ),
    markedResolvedBy: [...markedBy.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
    ),
    confidence,
  };
}

/**
 * Index captures to their rhythm, for surfaces that need a per-capture lookup
 * (the weekly digest, for example) rather than the whole grouping.
 *
 * @param {Array<object>} items
 * @param {object} [options] same options as buildRhythms
 * @returns {Map<string, object>} capture id → rhythm
 */
export function indexRhythms(items, options = {}) {
  const index = new Map();
  for (const rhythm of buildRhythms(items, options)) {
    for (const item of rhythm.items) {
      if (item?.id) index.set(String(item.id), rhythm);
    }
  }
  return index;
}

/**
 * How evenly the noticing was split, 0 (one person captured everything) to 1.
 * Distance of the busiest share from a fair split, so it stays explainable for
 * any household size instead of assuming two people.
 *
 * @param {number} topShare
 * @param {number} [peopleCount]
 * @returns {number}
 */
export function balanceFromShares(topShare, peopleCount = 2) {
  const count = Math.max(1, Math.floor(Number(peopleCount) || 1));
  if (count === 1) return 0;
  const share = Math.min(1, Math.max(0, Number(topShare) || 0));
  const fairShare = 1 / count;
  if (share <= fairShare) return 1;
  return Math.max(0, 1 - (share - fairShare) / (1 - fairShare));
}
