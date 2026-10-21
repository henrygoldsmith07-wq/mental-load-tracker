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
 * Everything stays on the device it was entered on — no sync of answers, no
 * accounts. The product records only that a check-in opened or completed (see
 * `src/lib/server/signals.ts`); the answers themselves never leave this
 * device. Answers are exportable as text so a household can compare
 * across months themselves. Nothing here claims benefit; it only enables the
 * pre/post comparison.
 *
 * Kept pure over an injected storage so `node --test` can exercise it.
 */

import { weekKeyOf } from "./rhythm.mjs";

const KEY = "noticed.review-pulse.v1";
export const PULSE_SCALE = ["No", "A little", "Mostly", "Yes"];

export function reviewPulseStorageKey(householdId, userId) {
  return `${KEY}:${encodeURIComponent(String(householdId))}:${encodeURIComponent(String(userId))}`;
}

// Stamped onto every submitted observation so history remembers which
// engines produced it, independent of whatever runs at export time.
import { STUDY_VERSION, PATTERN_ENGINE_VERSION } from "./study.mjs";
export const PULSE_QUESTION_VERSION = "pulse-questions-v3";

/** Stable week key matching the app's Sunday-start weeks, in local calendar
 *  time. Formatted from local components so UTC+ zones never mislabel the
 *  week by one day across daylight-saving shifts.
 *
 *  This reads the one week definition — `weekKeyOf` in `rhythm.mjs` — rather
 *  than keeping a second copy of the arithmetic. `reviewProgress.mjs` keeps
 *  the same key for the same reason: two copies of "which week is it" is how
 *  the pulse and the progress record start disagreeing. */
export function weekKey(now = new Date()) {
  return weekKeyOf(now);
}

export function readPulseRecords(storage, storageKey = KEY) {
  try {
    const parsed = JSON.parse(storage.getItem(storageKey) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAll(storage, records, storageKey = KEY) {
  try {
    storage.setItem(storageKey, JSON.stringify(records));
  } catch {
    // Storage unavailable (private mode, quota) — the pulse is optional by design.
  }
}

/** Mark that the weekly review panel was rendered this week. Idempotent. */
export function recordReviewOpened(storage, now = new Date(), storageKey = KEY) {
  const records = readPulseRecords(storage, storageKey);
  const week = weekKey(now);
  if (!records.some((record) => record.week === week && record.openedAt)) {
    records.push({ week, openedAt: new Date(now).toISOString() });
    writeAll(storage, records, storageKey);
  }
  return records;
}

/**
 * Should the check-in be offered this week? Only when the review was opened
 * this week and the week is neither completed nor explicitly deferred.
 */
export function needsPulse(records, now = new Date()) {
  const week = weekKey(now);
  const opened = records.some((r) => r.week === week && r.openedAt);
  const settled = records.some(
    (r) =>
      r.week === week &&
      (typeof r.clarity === "number" || Boolean(r.skippedAt)),
  );
  return opened && !settled;
}

/**
 * Explicitly defer this week's check-in. The choice is durable: after a
 * reload the questions do not reappear, and the study classifies the week as
 * `skipped` — distinct from answered and from not-opened.
 */
export function skipCheckIn(storage, now = new Date(), storageKey = KEY) {
  const records = readPulseRecords(storage, storageKey);
  const week = weekKey(now);
  const existing = records.find((r) => r.week === week);
  if (existing) {
    if (!existing.skippedAt) existing.skippedAt = new Date(now).toISOString();
  } else {
    records.push({ week, skippedAt: new Date(now).toISOString() });
  }
  writeAll(storage, records, storageKey);
  return records;
}

function clampScale(value) {
  return Math.min(3, Math.max(0, Math.round(Number(value))));
}

/**
 * Atomically persist a completed weekly observation.
 *
 * Both self-reports are required real values on the 0–3 scale — a missing
 * answer must never be defaulted to 0, because zero is a genuine response
 * ("no clarity at all") while missing means missing. A partial submission
 * throws and writes nothing. Versions are stamped at submission time so a
 * record permanently remembers which engines produced its experience.
 *
 * @returns {Array} updated records
 * @throws {TypeError} when either self-report is missing/out of range
 */
export function submitCheckIn(
  storage,
  { clarity, followThrough, awareness } = {},
  now = new Date(),
  storageKey = KEY,
) {
  const valid = (v) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 3;
  if (!valid(clarity) || !valid(followThrough)) {
    throw new TypeError(
      "a weekly observation requires both clarity and follow-through (0-3); missing answers must stay missing",
    );
  }
  const records = readPulseRecords(storage, storageKey);
  const week = weekKey(now);
  let entry = records.find((r) => r.week === week);
  if (!entry) {
    entry = { week, openedAt: new Date(now).toISOString() };
    records.push(entry);
  }
  entry.clarity = clampScale(clarity);
  entry.followThrough = clampScale(followThrough);
  // Probe states: offered/answered/skipped stay distinct; a skipped probe is
  // not a wrong one.
  entry.awarenessOffered =
    typeof awareness?.offered === "boolean" ? awareness.offered : false;
  entry.awarenessCorrect =
    typeof awareness?.correct === "boolean" ? awareness.correct : null;
  if (entry.awarenessOffered && entry.awarenessCorrect === null) {
    entry.awarenessSkipped = true;
  }
  if (typeof awareness?.type === "string") entry.probeType = awareness.type;
  if (typeof awareness?.version === "string") {
    entry.awarenessQuestionVersion = awareness.version;
  }
  entry.submittedAt = new Date(now).toISOString();
  entry.studyVersion = STUDY_VERSION;
  entry.pulseQuestionVersion = PULSE_QUESTION_VERSION;
  entry.patternEngineVersion = PATTERN_ENGINE_VERSION;
  writeAll(storage, records, storageKey);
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
