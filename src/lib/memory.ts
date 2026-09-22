import type { Item } from "./types";

/**
 * A small, deliberately explainable model of a household rhythm. The model
 * works from the words people already logged; it does not try to infer intent
 * or turn a household into a score.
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

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "at",
  "check",
  "for",
  "i",
  "in",
  "is",
  "it",
  "my",
  "need",
  "needs",
  "of",
  "on",
  "organise",
  "organize",
  "please",
  "the",
  "to",
  "up",
  "what",
  "with",
  "would",
  "you",
]);

function validDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function weekStart(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return start;
}

function weekKey(date: Date): string {
  return dateKey(weekStart(date));
}

function isSameWeekAs(date: Date, now: Date): boolean {
  return weekKey(date) === weekKey(now);
}

function dayName(day: number): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long" }).format(
    new Date(2024, 0, 7 + day),
  );
}

function singularize(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

/** Convert a free-text item into comparable, non-judgmental topic words. */
export function memoryTokens(text: string): string[] {
  const words = text
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(singularize)
    .filter((word) => !STOP_WORDS.has(word));

  return Array.from(new Set(words));
}

/**
 * Similarity is intentionally transparent: it is the overlap of topic words
 * plus a containment check for short variants such as “school requirements”
 * and “check school requirements for next week”.
 */
export function memorySimilarity(left: string, right: string): number {
  const leftTokens = memoryTokens(left);
  const rightTokens = memoryTokens(right);
  if (leftTokens.length === 0 || rightTokens.length === 0) return 0;

  const rightSet = new Set(rightTokens);
  const intersection = leftTokens.filter((token) => rightSet.has(token)).length;
  if (intersection === 0) return 0;
  const union = new Set([...leftTokens, ...rightTokens]).size;
  const jaccard = intersection / union;
  const containment = intersection / Math.min(leftTokens.length, rightTokens.length);
  return Math.max(jaccard, containment * 0.9);
}

type PatternCluster = {
  items: Item[];
  representative: string;
};

function clusterItems(items: Item[]): PatternCluster[] {
  const clusters: PatternCluster[] = [];

  for (const item of items) {
    const tokens = memoryTokens(item.text);
    if (tokens.length === 0) continue;

    let best: PatternCluster | null = null;
    let bestScore = 0;
    for (const cluster of clusters) {
      const score = memorySimilarity(item.text, cluster.representative);
      if (score > bestScore) {
        best = cluster;
        bestScore = score;
      }
    }

    // A single shared generic word (e.g. “school”) is not a recurring topic.
    if (best && bestScore >= 0.56) {
      best.items.push(item);
    } else {
      clusters.push({ items: [item], representative: item.text });
    }
  }

  return clusters;
}

function patternId(label: string): string {
  return memoryTokens(label).join("-") || "quiet-rhythm";
}

function formatPatternLabel(items: Item[]): string {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.text, (counts.get(item.text) ?? 0) + 1);
  }

  return Array.from(counts.entries()).sort((a, b) => {
    // Prefer the wording that appears most often, then the shorter wording
    // because it reads better in a compact card.
    return b[1] - a[1] || a[0].length - b[0].length;
  })[0]?.[0] ?? items[0]?.text ?? "A recurring household detail";
}

/**
 * Find topics that recur across separate weeks. Two entries on one day are a
 * cluster, not a pattern; the separate-week requirement keeps this useful and
 * avoids prematurely labelling a one-off busy weekend as a household rhythm.
 */
export function detectRecurringWork(
  items: Item[],
  now = new Date(),
): WorkMemoryPattern[] {
  const datedItems = items
    .filter((item) => !item.pending)
    .map((item) => ({ item, date: validDate(item.created_at) }))
    .filter((entry): entry is { item: Item; date: Date } => Boolean(entry.date))
    .filter(({ date }) => date.getTime() <= now.getTime());

  return clusterItems(datedItems.map(({ item }) => item))
    .map((cluster): WorkMemoryPattern | null => {
      const dated = cluster.items
        .map((item) => ({ item, date: validDate(item.created_at) }))
        .filter((entry): entry is { item: Item; date: Date } => Boolean(entry.date));
      const weeks = new Set(dated.map(({ date }) => weekKey(date)));
      if (dated.length < 2 || weeks.size < 2) return null;

      const dayCounts = new Map<number, number>();
      for (const { date } of dated) {
        dayCounts.set(date.getDay(), (dayCounts.get(date.getDay()) ?? 0) + 1);
      }
      const typicalDay = Array.from(dayCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
      const sorted = [...dated].sort((a, b) => a.date.getTime() - b.date.getTime());
      const cadenceConfidence = Math.min(1, weeks.size / Math.max(3, dated.length));

      return {
        id: patternId(formatPatternLabel(cluster.items)),
        label: formatPatternLabel(cluster.items),
        count: dated.length,
        weekCount: weeks.size,
        typicalDay: dayName(typicalDay),
        confidence: Number((0.45 + cadenceConfidence * 0.4 + Math.min(0.15, dated.length / 40)).toFixed(2)),
        firstSeenAt: sorted[0].item.created_at,
        lastSeenAt: sorted[sorted.length - 1].item.created_at,
        examples: Array.from(new Set(cluster.items.map((item) => item.text))).slice(0, 3),
      };
    })
    .filter((pattern): pattern is WorkMemoryPattern => Boolean(pattern))
    .sort((a, b) => b.weekCount - a.weekCount || b.count - a.count || b.lastSeenAt.localeCompare(a.lastSeenAt));
}

/** Items another household member resolved during the current week. */
export function handledByOtherThisWeek(
  items: Item[],
  currentUserId: string,
  currentName: string,
  now = new Date(),
): Item[] {
  return items
    .filter((item) => {
      const resolvedAt = validDate(item.resolved_at);
      const resolvedByOther = item.resolved_by_user_id
        ? item.resolved_by_user_id !== currentUserId
        : Boolean(item.resolved_by && item.resolved_by !== currentName);

      return Boolean(
        !item.pending &&
          item.resolved &&
          item.resolved_by &&
          resolvedByOther &&
          resolvedAt &&
          isSameWeekAs(resolvedAt, now),
      );
    })
    .sort((a, b) => {
      const aDate = validDate(a.resolved_at)?.getTime() ?? 0;
      const bDate = validDate(b.resolved_at)?.getTime() ?? 0;
      return bDate - aDate;
    });
}

export function reviewStorageKey(householdId: string, userId: string, now = new Date()): string {
  return `noticed:weekly-memory:${householdId}:${userId}:${weekKey(now)}`;
}

function guessEntries(text: string): string[] {
  return text
    .split(/[\n,;]+/)
    .map((entry) => entry.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 20);
}

/** Compare a person's own memory to the actual handled items, one-to-one. */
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
  const start = weekStart(now);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const format = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric" });
  return `${format.format(start)}–${format.format(end)}`;
}
