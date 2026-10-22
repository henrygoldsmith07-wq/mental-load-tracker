import type { Item } from "./types";
import { topicSimilarity, topicTokens } from "./textSimilarity.mjs";
import {
  buildRhythms,
  representativeLabel,
  rhythmIdFor,
  weekdayName,
  weekKeyOf,
} from "./rhythm.mjs";

/**
 * The invisible-work memory: "what have I already noticed this week?"
 *
 * Recurrence comes from the shared rhythm engine, so the rhythms named here
 * are the same rhythms the forecast projects and the monthly patterns count.
 *
 * One naming rule runs through this file. The board records who NOTICED a
 * thing and who MARKED IT DONE. It does not record who handled, carried or
 * performed the work, so nothing here claims to. That distinction is the
 * difference between a shared memory and a scoreboard.
 */

export type WorkMemoryPattern = {
  id: string;
  label: string;
  count: number;
  weekCount: number;
  typicalDay: string;
  confidence: number;
  firstSeenAt: string;
  lastSeenAt: string;
  examples: string[];
};

export type RecallResult = {
  guessEntries: string[];
  remembered: Item[];
  missed: Item[];
  extras: string[];
  percentage: number;
};

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Convert a free-text item into comparable, non-judgmental topic words. */
export function memoryTokens(text: string): string[] {
  return topicTokens(text);
}

/** Shared explainable similarity used by memory and forecasting. */
export function memorySimilarity(left: string, right: string): number {
  return topicSimilarity(left, right);
}

/**
 * Topics that come back across separate weeks.
 *
 * Two captures on one day are a cluster, not a rhythm; requiring separate
 * weeks stops a single busy weekend being called a household pattern. The
 * grouping itself is the engine's, not a local approximation of it.
 */
export function detectRecurringWork(
  items: Item[],
  now = new Date(),
): WorkMemoryPattern[] {
  return buildRhythms(items, { now, minCaptures: 2 })
    .filter((rhythm) => rhythm.weeksSeen >= 2)
    .map((rhythm) => ({
      id: rhythmIdFor(rhythm.label),
      label: rhythm.label,
      count: rhythm.occurrences,
      weekCount: rhythm.weeksSeen,
      typicalDay: weekdayName(rhythm.typicalWeekday),
      confidence: rhythm.confidence,
      firstSeenAt: rhythm.firstSeenAt,
      lastSeenAt: rhythm.lastSeenAt,
      examples: Array.from(
        new Set(rhythm.items.map((item) => String(item.text ?? "")).filter(Boolean)),
      ).slice(0, 3),
    }))
    .sort(
      (a, b) => b.weekCount - a.weekCount || b.count - a.count || b.lastSeenAt.localeCompare(a.lastSeenAt),
    );
}

/**
 * Items another household member MARKED DONE during the current week.
 *
 * Named for what the record actually contains. This is deliberately not called
 * "handled": the person who marks something done is often not the person who
 * did it, and the review ritual asks "what came back to mind", which this set
 * is an honest prompt for.
 */
export function markedDoneByOtherThisWeek(
  items: Item[],
  currentUserId: string,
  currentName: string,
  now = new Date(),
): Item[] {
  const thisWeek = weekKeyOf(now);
  return items
    .filter((item) => {
      const markedAt = validDate(item.resolved_at);
      const markedByOther = item.resolved_by_user_id
        ? item.resolved_by_user_id !== currentUserId
        : Boolean(item.resolved_by && item.resolved_by !== currentName);

      return Boolean(
        !item.pending &&
          item.resolved &&
          item.resolved_by &&
          markedByOther &&
          markedAt &&
          weekKeyOf(markedAt) === thisWeek,
      );
    })
    .sort((a, b) => {
      const aDate = validDate(a.resolved_at)?.getTime() ?? 0;
      const bDate = validDate(b.resolved_at)?.getTime() ?? 0;
      return bDate - aDate;
    });
}

/**
 * Whether the invisible-work memory has anything to ask about at all.
 *
 * The memory panel asks one of two questions — what your partner got done this
 * week, and which rhythms keep coming back — and it has nothing to ask when
 * neither has an answer.
 *
 * That used to be decided inside the panel, which meant nobody else could ask.
 * The review's third step therefore had a heading and nothing under it: every
 * other step says something when the evidence is thin, and this one said
 * nothing at all. So the answer lives here, once, and both the panel and the
 * step read it. Two callers deciding it separately is how a step claims there
 * is nothing to show while a panel sits underneath it.
 */
export function hasInvisibleWorkToRecall(
  items: Item[],
  currentUserId: string,
  currentName: string,
  now = new Date(),
): boolean {
  if (markedDoneByOtherThisWeek(items, currentUserId, currentName, now).length > 0) return true;
  return detectRecurringWork(items, now).length > 0;
}

export function reviewStorageKey(householdId: string, userId: string, now = new Date()): string {
  return `noticed:weekly-memory:${householdId}:${userId}:${weekKeyOf(now)}`;
}

/**
 * Split a multi-line entry into the separate things a person listed.
 *
 * Shared, and deliberately not written twice. The recall ritual always asked
 * "which of these do you remember?", so it has always split pasted text on
 * newlines, commas and semicolons and stripped list bullets. Capture did not:
 * it stored "bins out / school form / milk" as one row and CSS collapsed it
 * into the single unreadable line "bins out school form milk", silently
 * discarding two of the three things someone had just noticed.
 *
 * One rule, both callers. A future change to what counts as a separator cannot
 * make the two surfaces disagree about the same string.
 */
export function splitCapturedEntries(text: string, limit = 20): string[] {
  return text
    .split(/[\n,;]+/)
    .map((entry) => entry.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .slice(0, limit);
}

function guessEntries(text: string): string[] {
  return splitCapturedEntries(text);
}

/** Compare a person's own memory to what was actually marked done, one-to-one. */
export function scoreRecallGuess(guess: string, actual: Item[]): RecallResult {
  const entries = guessEntries(guess);
  const matchedActual = new Set<string>();
  const remembered: Item[] = [];
  const matchedEntries = new Set<number>();

  actual.forEach((item) => {
    let bestIndex = -1;
    let bestScore = 0;
    entries.forEach((entry, index) => {
      if (matchedEntries.has(index)) return;
      const score = memorySimilarity(entry, item.text);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });

    if (bestIndex >= 0 && bestScore >= 0.48) {
      matchedActual.add(item.id);
      matchedEntries.add(bestIndex);
      remembered.push(item);
    }
  });

  const missed = actual.filter((item) => !matchedActual.has(item.id));
  const extras = entries.filter((_, index) => !matchedEntries.has(index));
  return {
    guessEntries: entries,
    remembered,
    missed,
    extras,
    percentage: actual.length === 0 ? 0 : Math.round((remembered.length / actual.length) * 100),
  };
}

export function weekLabel(now = new Date()): string {
  // The week starts on Sunday, and it starts there because `weekKeyOf` says so
  // — not because this function subtracts `getDay()` again. The anchor is read
  // back out of the one week definition, so a label and the week it names can
  // never drift apart.
  const anchor = new Date(`${weekKeyOf(now)}T00:00:00`);
  const end = new Date(anchor);
  end.setDate(end.getDate() + 6);
  const format = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric" });
  return `${format.format(anchor)}–${format.format(end)}`;
}

export { representativeLabel };
