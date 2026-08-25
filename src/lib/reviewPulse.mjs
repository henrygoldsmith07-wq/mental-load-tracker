/**
 * Optional, local-only weekly review pulse.
 *
 * The validation question is "does the weekly review improve awareness and
 * coordination around invisible household work?" Engagement cannot answer
 * that; only the partners' own repeated measures can. This module records
 * whether the review was opened and, if the household chooses to answer, two
 * lightweight weekly self-reports:
 *
 *   1. "I have a clear picture of what my partner is carrying." (clarity)
 *   2. "Things we noticed actually got done."                   (follow-through)
 *
 * Everything stays on the device it was entered on — no sync, no analytics,
 * no accounts. Answers are exportable as text so a household can compare
 * across months themselves. Nothing here claims benefit; it only enables the
 * pre/post comparison.
 *
 * Kept pure over an injected storage so `node --test` can exercise it.
 */

const KEY = "noticed.review-pulse.v1";
export const PULSE_SCALE = ["No", "A little", "Mostly", "Yes"];

function startOfWeek(now) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d;
}

/** Stable week key matching the app's Sunday-start weeks, in local calendar
 *  time. Formatted from local components so UTC+ zones never mislabel the
 *  week by one day across daylight-saving shifts. */
export function weekKey(now = new Date()) {
  const d = startOfWeek(now);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function readAll(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAll(storage, records) {
  try {
    storage.setItem(KEY, JSON.stringify(records));
  } catch {
    // Storage unavailable (private mode, quota) — the pulse is optional by design.
  }
}

/** Mark that the weekly review panel was rendered this week. Idempotent. */
export function recordReviewOpened(storage, now = new Date()) {
  const records = readAll(storage);
  const week = weekKey(now);  if (!records.some((record) => record.week === week && record.openedAt)) {
    records.push({ week, openedAt: new Date(now).toISOString() });
    writeAll(storage, records);
  }
  return records;
}

/**
 * Should the pulse questions be offered this week? Only when the review was
 * actually opened this week and not already answered for it.
 */
export function needsPulse(records, now = new Date()) {
  const week = weekKey(now);
  const opened = records.some((r) => r.week === week && r.openedAt);
  const answered = records.some(
    (r) => r.week === week && typeof r.clarity === "number",
  );
  return opened && !answered;
}

/** Persist this week's answers; scores are clamped integers on a 0–3 scale.
 *  `awarenessCorrect` (boolean | null) records the pre-reveal accuracy
 *  question outcome; null means skipped, not wrong. */
export function savePulseAnswers(storage, answers, now = new Date()) {
  const clamp = (value) =>
    Math.min(3, Math.max(0, Math.round(Number(value ?? 0))));
  const records = readAll(storage);
  const week = weekKey(now);
  const existing = records.find((r) => r.week === week);
  const entry = existing ?? { week, openedAt: new Date(now).toISOString() };
  entry.clarity = clamp(answers?.clarity);
  entry.followThrough = clamp(answers?.followThrough);
  if (
    typeof answers?.awarenessCorrect === "boolean" ||
    answers?.awarenessCorrect === null
  ) {
    entry.awarenessCorrect = answers.awarenessCorrect;
  }
  entry.answeredAt = new Date(now).toISOString();
  if (!existing) records.push(entry);
  writeAll(storage, records);
  return records;
}

/**
 * Aggregate across answered weeks: the change between the very first and the
 * most recent self-report — the repeated measure itself, nothing more.
 */
export function summarizePulse(records) {
  const answered = records
    .filter((r) => typeof r.clarity === "number")
    .sort((a, b) => new Date(a.week) - new Date(b.week));
  if (answered.length === 0) return null;

  const first = answered[0];
  const latest = answered[answered.length - 1];

  return {
    weeksAnswered: answered.length,
    clarity: { first: first.clarity, latest: latest.clarity },
    followThrough: {
      first: first.followThrough,
      latest: latest.followThrough,
    },
  };
}

/** Human-readable export for a household comparing itself over time. */
export function formatPulseHistory(records) {
  const summary = summarizePulse(records);
  const lines = (Array.isArray(records) ? records : [])
    .filter((r) => r.openedAt)
    .sort((a, b) => new Date(a.week) - new Date(b.week))
    .map((r) => {
      const answered =
        typeof r.clarity === "number"
          ? ` clarity ${r.clarity}/3, follow-through ${r.followThrough}/3`
          : "";
      return `${r.week}: review opened${answered}`;
    });
  if (!summary) return lines.join("\n");
  lines.push(
    "",
    `Weeks answered: ${summary.weeksAnswered}`,
    `Clarity: ${summary.clarity.first.toFixed(1)} -> ${summary.clarity.latest.toFixed(1)} (of 3)`,
    `Follow-through: ${summary.followThrough.first.toFixed(1)} -> ${summary.followThrough.latest.toFixed(1)} (of 3)`,
  );
  return lines.join("\n");
}
