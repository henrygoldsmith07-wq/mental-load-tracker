/**
 * A small, conservative horizon for Noticed's anticipatory layer.
 *
 * The forecast is derived only from captures already on the board. It looks
 * for a topic that has appeared across at least two separate weeks, then
 * projects its most common weekday into the next seven days. This is a
 * "may surface" signal, never a deadline: no item is created, assigned, or
 * sent anywhere.
 *
 * Kept free of I/O so the horizon can be tested with a fixed clock.
 */

const DAY_MS = 86_400_000;
const FORECAST_WINDOW_DAYS = 7;
const HISTORY_WINDOW_DAYS = 84;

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

function startOfDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function dateKey(value) {
  const date = startOfDay(value);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function weekKey(value) {
  const date = startOfDay(value);
  date.setDate(date.getDate() - date.getDay());
  return dateKey(date);
}

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function singularize(token) {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

function tokens(text) {
  return Array.from(
    new Set(
      String(text ?? "")
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(singularize)
        .filter((word) => !STOP_WORDS.has(word)),
    ),
  );
}

function similarity(left, right) {
  const leftTokens = tokens(left);
  const rightTokens = tokens(right);
  if (leftTokens.length === 0 || rightTokens.length === 0) return 0;

  const rightSet = new Set(rightTokens);
  const intersection = leftTokens.filter((token) => rightSet.has(token)).length;
  if (intersection === 0) return 0;
  const union = new Set([...leftTokens, ...rightTokens]).size;
  const jaccard = intersection / union;
  const containment = intersection / Math.min(leftTokens.length, rightTokens.length);
  return Math.max(jaccard, containment * 0.9);
}

function clusterCaptures(captures) {
  const clusters = [];

  for (const capture of captures) {
    let best = null;
    let bestScore = 0;
    for (const cluster of clusters) {
      const score = similarity(capture.text, cluster.representative);
      if (score > bestScore) {
        best = cluster;
        bestScore = score;
      }
    }

    // One generic shared word is not enough to call something a rhythm.
    if (best && bestScore >= 0.56) best.items.push(capture);
    else clusters.push({ representative: capture.text, items: [capture] });
  }

  return clusters;
}

function dayName(day) {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long" }).format(
    new Date(2024, 0, 7 + day),
  );
}

function representativeLabel(items) {
  const counts = new Map();
  for (const item of items) {
    counts.set(item.text, (counts.get(item.text) ?? 0) + 1);
  }
  return Array.from(counts.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].length - b[0].length,
  )[0]?.[0] ?? "A recurring household detail";
}

function addDays(value, days) {
  const date = startOfDay(value);
  date.setDate(date.getDate() + days);
  return date;
}

/**
 * Return recurring topics that may surface in the next seven days.
 *
 * @param {Array<{text?: string, created_at?: string, pending?: boolean}>} items
 * @param {Date} [now]
 * @param {number} [horizonDays]
 * @returns {Array<{
 *   id: string,
 *   label: string,
 *   nextDate: string,
 *   daysUntil: number,
 *   typicalDay: string,
 *   appearances: number,
 *   weeksSeen: number,
 *   consistency: number,
 *   evidence: string,
 *   examples: string[]
 * }>}
 */
export function forecastUpcomingWork(
  items,
  now = new Date(),
  horizonDays = FORECAST_WINDOW_DAYS,
) {
  const today = startOfDay(now);
  const nowMs = now.getTime();
  const oldestMs = today.getTime() - HISTORY_WINDOW_DAYS * DAY_MS;
  const captures = (Array.isArray(items) ? items : [])
    .filter((item) => !item?.pending)
    .map((item) => ({ item, date: validDate(item?.created_at) }))
    .filter((entry) => entry.date && entry.date.getTime() <= nowMs)
    .filter((entry) => entry.date.getTime() >= oldestMs)
    .map(({ item, date }) => ({
      text: String(item.text ?? "").trim(),
      date,
    }))
    .filter((capture) => capture.text.length > 0);

  const forecast = [];
  for (const cluster of clusterCaptures(captures)) {
    const weeks = new Set(cluster.items.map((item) => weekKey(item.date)));
    // Two coincidentally similar weeks are not enough to forecast a household rhythm.
    if (cluster.items.length < 3 || weeks.size < 3) continue;

    const dayCounts = new Map();
    for (const item of cluster.items) {
      dayCounts.set(item.date.getDay(), (dayCounts.get(item.date.getDay()) ?? 0) + 1);
    }
    const [typicalDayIndex, typicalDayCount] = Array.from(dayCounts.entries()).sort(
      (a, b) => b[1] - a[1] || a[0] - b[0],
    )[0] ?? [0, 0];

    let daysUntil = (typicalDayIndex - today.getDay() + 7) % 7;
    const todayKey = dateKey(today);
    if (daysUntil === 0 && cluster.items.some((item) => dateKey(item.date) === todayKey)) {
      daysUntil = 7;
    }
    if (daysUntil > horizonDays) continue;

    const nextDate = addDays(today, daysUntil);
    const label = representativeLabel(cluster.items);
    const consistency = Number((typicalDayCount / cluster.items.length).toFixed(2));
    const examples = Array.from(new Set(cluster.items.map((item) => item.text))).slice(0, 3);
    forecast.push({
      id: `${tokens(label).join("-") || "quiet-forecast"}-${dateKey(nextDate)}`,
      label,
      nextDate: dateKey(nextDate),
      daysUntil,
      typicalDay: dayName(typicalDayIndex),
      appearances: cluster.items.length,
      weeksSeen: weeks.size,
      consistency,
      evidence: `Seen ${cluster.items.length} ${cluster.items.length === 1 ? "time" : "times"} across ${weeks.size} ${weeks.size === 1 ? "week" : "weeks"}`,
      examples,
    });
  }

  return forecast
    .sort((a, b) => a.daysUntil - b.daysUntil || b.consistency - a.consistency || a.label.localeCompare(b.label))
    .slice(0, 4);
}

/** @param {string} isoDate @param {Date} [now] */
export function formatForecastWhen(isoDate, now = new Date()) {
  // `YYYY-MM-DD` is a local calendar date here, not a UTC instant. Parsing it
  // by parts keeps the weekday stable for households west of Greenwich too.
  const parts = String(isoDate ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const target = parts
    ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))
    : validDate(isoDate);
  if (!target) return "soon";
  const daysUntil = Math.round((startOfDay(target).getTime() - startOfDay(now).getTime()) / DAY_MS);
  if (daysUntil === 0) return "today";
  if (daysUntil === 1) return "tomorrow";
  return new Intl.DateTimeFormat("en-GB", { weekday: "long" }).format(target);
}
