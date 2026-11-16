import { buildRhythms, dateKey, rhythmIdFor, weekdayName } from "./rhythm.mjs";

/**
 * A small, conservative horizon for Noticed's anticipatory layer.
 *
 * The forecast reads only captures already on the board. It takes a rhythm
 * that has recurred across at least three separate weeks and projects its most
 * common weekday into the next seven days. This is a "may surface" signal,
 * never a deadline: no item is created, assigned, or sent anywhere.
 *
 * Grouping comes from the shared rhythm engine, so a rhythm the monthly
 * patterns call recurring is the same rhythm projected here. The floor (three
 * appearances across three weeks) is this surface's own confidence threshold,
 * not a different definition of "the same thing again".
 *
 * Kept free of I/O so the horizon can be tested with a fixed clock.
 */

const DAY_MS = 86_400_000;
const FORECAST_WINDOW_DAYS = 7;
const HISTORY_WINDOW_DAYS = 84;

/** A forecast needs real repetition, not two similar weeks. */
const FORECAST_MIN_APPEARANCES = 3;
const FORECAST_MIN_WEEKS = 3;

function startOfDay(value) {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function addDays(value, days) {
  const date = startOfDay(value);
  date.setDate(date.getDate() + days);
  return date;
}

/**
 * Return recurring rhythms that may surface in the next seven days.
 *
 * @param {Array<{text?: string, created_at?: string, pending?: boolean}>} items
 * @param {Date} [now]
 * @param {number} [horizonDays]
 * @returns {Array<{
 *   id: string, label: string, nextDate: string, daysUntil: number,
 *   typicalDay: string, appearances: number, weeksSeen: number,
 *   consistency: number, evidence: string, examples: string[]
 * }>}
 */
export function forecastUpcomingWork(
  items,
  now = new Date(),
  horizonDays = FORECAST_WINDOW_DAYS,
) {
  const today = startOfDay(now);

  const forecast = [];
  for (const rhythm of buildRhythms(items, {
    now,
    windowDays: HISTORY_WINDOW_DAYS,
    minCaptures: FORECAST_MIN_APPEARANCES,
  })) {
    // Two coincidentally similar weeks are not enough to forecast a rhythm.
    if (rhythm.occurrences < FORECAST_MIN_APPEARANCES || rhythm.weeksSeen < FORECAST_MIN_WEEKS) {
      continue;
    }

    const dated = rhythm.items
      .map((item) => ({ item, date: validDate(item.created_at) }))
      .filter((entry) => entry.date);
    const dayCounts = new Map();
    for (const { date } of dated) {
      dayCounts.set(date.getDay(), (dayCounts.get(date.getDay()) ?? 0) + 1);
    }
    const [typicalDayIndex, typicalDayCount] = Array.from(dayCounts.entries()).sort(
      (a, b) => b[1] - a[1] || a[0] - b[0],
    )[0] ?? [0, 0];

    let daysUntil = (typicalDayIndex - today.getDay() + 7) % 7;
    const todayKey = dateKey(today);
    // Already captured today: the next likely day is a week out, not now.
    if (daysUntil === 0 && dated.some((entry) => dateKey(entry.date) === todayKey)) {
      daysUntil = 7;
    }
    // A projection a full week out is the EIGHTH day when today already had
    // one, which sits outside a seven-day horizon. `>` let it through.
    if (daysUntil >= horizonDays) continue;

    const nextDate = addDays(today, daysUntil);
    forecast.push({
      id: `${rhythmIdFor(rhythm.label)}-${dateKey(nextDate)}`,
      label: rhythm.label,
      nextDate: dateKey(nextDate),
      daysUntil,
      typicalDay: weekdayName(typicalDayIndex),
      appearances: rhythm.occurrences,
      weeksSeen: rhythm.weeksSeen,
      consistency: Number((typicalDayCount / rhythm.occurrences).toFixed(2)),
      evidence: `Seen ${rhythm.occurrences} ${rhythm.occurrences === 1 ? "time" : "times"} across ${rhythm.weeksSeen} ${rhythm.weeksSeen === 1 ? "week" : "weeks"}`,
      examples: Array.from(new Set(rhythm.items.map((item) => item.text))).slice(0, 3),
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
