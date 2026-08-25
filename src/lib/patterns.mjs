/**
 * Month-scale pattern detection for Noticed's weekly review.
 *
 * The product moment is when two people see what repeatedly had to be
 * remembered, anticipated and followed up — and who was noticing it. This
 * module derives those patterns entirely on-device from the household's own
 * history: theme × person concentration, how evenly noticing was shared
 * compared with last month, and recurring responsibilities that keep coming
 * back without sticking.
 *
 * Everything surfaced here is a plain observation. Nothing becomes a score,
 * a leaderboard, or an assignment; the only action offered is words — a
 * conversation starter the pair can use to talk, or to redistribute a
 * responsibility between themselves.
 *
 * Kept free of I/O so `node --test` can exercise it with a fixed clock.
 */

import { inferCategory } from "./categories.mjs";
import { normalizeNoticedText } from "./weekly.mjs";

/** Below this many notices a concentration claim is noise, not a pattern. */
export const CONCENTRATION_MIN_NOTICES = 3;
/** "Almost always by the same person." */
export const CONCENTRATION_MIN_SHARE = 0.7;
/** Last month needs enough signal before a trend means anything. */
export const TREND_MIN_PREV_COUNT = 2;
/** Balance must move at least this much month-over-month to be called. */
export const BALANCE_TREND_DELTA = 0.15;

function monthStart(date, offsetMonths = 0) {
  return new Date(date.getFullYear(), date.getMonth() - offsetMonths, 1);
}

/**
 * How evenly the noticing was split, 0 (one person carried everything) to
 * 1 (perfectly even). Intentionally simple and explainable over any number
 * of household members: distance of the busiest share from a fair split.
 */
export function balanceFromShares(topShare) {
  return 1 - Math.abs(topShare - 0.5) * 2;
}

function aggregateThemes(items, startMs, endMs) {
  const themes = new Map();
  for (const item of items) {
    const createdAt = new Date(item.created_at ?? 0).getTime();
    if (!(createdAt >= startMs && createdAt < endMs)) continue;
    const category = inferCategory(item.text);
    if (!category) continue;

    const entry =
      themes.get(category.id) ??
      { ...category, count: 0, byPerson: new Map() };
    entry.count += 1;
    const person = String(item.noticed_by ?? "Someone");
    const personEntry =
      entry.byPerson.get(person) ?? { count: 0, color: item.noticed_by_color };
    personEntry.count += 1;
    entry.byPerson.set(person, personEntry);
    themes.set(category.id, entry);
  }

  return Array.from(themes.values())
    .map((theme) => {
      const people = Array.from(theme.byPerson.entries())
        .map(([name, { count, color }]) => ({ name, count, color }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      const total = people.reduce((sum, p) => sum + p.count, 0) || 1;
      const topShare = people[0] ? people[0].count / total : 0;
      return {
        id: theme.id,
        label: theme.label,
        count: theme.count,
        people,
        topName: people[0]?.name ?? null,
        topShare,
        balance: balanceFromShares(topShare),
      };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Responsibilities whose normalized wording keeps coming back — re-noticed
 * within the period after being marked done, or still sitting open after
 * multiple notices. Both are the signature of a responsibility with no clear
 * shared expectation yet.
 */
export function findRecurringOpen(items, endMs) {
  const groups = new Map();
  for (const item of items) {
    if (item.pending) continue;
    const key = normalizeNoticedText(item.text);
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }

  const recurring = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const ordered = [...group].sort(
      (a, b) =>
        new Date(a.created_at ?? 0).getTime() -
        new Date(b.created_at ?? 0).getTime(),
    );
    const latest = ordered[ordered.length - 1];
    if (new Date(latest.created_at ?? 0).getTime() >= endMs) continue;

    let bounced = false;
    for (let i = 1; i < ordered.length && !bounced; i += 1) {
      const previous = ordered[i - 1];
      if (
        previous.resolved &&
        previous.resolved_at &&
        new Date(previous.resolved_at).getTime() <=
          new Date(ordered[i].created_at ?? 0).getTime()
      ) {
        bounced = true;
      }
    }
    const stillOpen = !latest.resolved;
    if (!(stillOpen || bounced)) continue;

    const byPerson = new Map();
    for (const item of ordered) {
      const person = String(item.noticed_by ?? "Someone");
      byPerson.set(person, (byPerson.get(person) ?? 0) + 1);
    }

    recurring.push({
      text: latest.text,
      occurrences: ordered.length,
      bounced,
      lastSeen: latest.created_at,
      noticedBy: Array.from(byPerson.entries()).sort((a, b) => b[1] - a[1]),
    });
  }

  return recurring.sort(
    (a, b) => new Date(b.lastSeen ?? 0) - new Date(a.lastSeen ?? 0),
  );
}

/**
 * Turn measured patterns into at most a handful of gated, plain sentences.
 * Every gate exists so silence is preferred to a shaky claim.
 */
export function buildInsights(themes, recurringOpen) {
  const insights = [];

  for (const theme of themes) {
    if (
      theme.count >= CONCENTRATION_MIN_NOTICES &&
      theme.topShare >= CONCENTRATION_MIN_SHARE &&
      theme.people.length >= 2
    ) {
      insights.push({
        id: `concentration:${theme.id}`,
        kind: "concentration",
        sentence: `${theme.label} was noticed ${theme.count} times this month — mostly by ${theme.topName}.`,
        starter: `${theme.topName} has been noticing most of the ${theme.label.toLowerCase()} things lately. Is that the split you both want?`,
      });
      break; // one concentration observation is enough per review
    }
  }

  for (const theme of themes) {
    if (
      theme.previousCount >= TREND_MIN_PREV_COUNT &&
      Math.abs(theme.balance - theme.previousBalance) >= BALANCE_TREND_DELTA
    ) {
      const moreShared = theme.balance > theme.previousBalance;
      insights.push({
        id: `trend:${theme.id}`,
        kind: "trend",
        sentence: moreShared
          ? `${theme.label} looks more evenly shared than last month.`
          : `${theme.label} has drifted toward one person compared with last month.`,
        starter: moreShared
          ? `${theme.label} seems to be landing more evenly between you at the moment. Worth naming what changed?`
          : `${theme.label} seems to be falling to one of you again lately. Is that deliberate?`,
      });
      break; // one trend observation is enough per review
    }
  }

  if (recurringOpen.length > 0) {
    const n = recurringOpen.length;
    const first = recurringOpen[0];
    insights.push({
      id: "recurring-open",
      kind: "recurring-open",
      sentence:
        n === 1
          ? `One recurring responsibility is still unresolved — “${first.text}”.`
          : `${n} recurring responsibilities keep coming back without sticking.`,
      starter:
        n === 1
          ? `“${first.text}” has come back more than once. What would make it stick for good?`
          : `A few things keep coming back — “${first.text}” among them. What would make them stick?`,
    });
  }

  return insights.slice(0, 3);
}

/**
 * Build the full monthly review shown inside the weekly review panel.
 *
 * @returns {{
 *   themes: Array,
 *   recurringOpen: Array,
 *   insights: Array,
 * }}
 */
export function buildMonthlyReview(items, now = new Date()) {
  const list = Array.isArray(items) ? items : [];
  const thisStart = monthStart(now);
  const nextStart = monthStart(now, -1);
  const prevStart = monthStart(now, 1);

  const themes = aggregateThemes(list, thisStart.getTime(), nextStart.getTime());
  const previous = new Map(
    aggregateThemes(list, prevStart.getTime(), thisStart.getTime()).map(
      (theme) => [theme.id, theme],
    ),
  );

  for (const theme of themes) {
    const prior = previous.get(theme.id);
    theme.previousCount = prior?.count ?? 0;
    theme.previousBalance = prior?.balance ?? null;
  }

  const recurringOpen = findRecurringOpen(list, nextStart.getTime());

  return { themes, recurringOpen, insights: buildInsights(themes, recurringOpen) };
}
