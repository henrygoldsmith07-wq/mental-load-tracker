/**
 * Prospective validation layer for Noticed's weekly review.
 *
 * The validation question is "does using the weekly review improve shared
 * awareness and coordination around invisible household work?" Answering it
 * honestly requires more than counting opens:
 *
 *  - a baseline taken before patterns can bias the answer;
 *  - outcomes measured repeatedly, with missing weeks kept missing;
 *  - sample-size gates so two weeks never read as "improved";
 *  - a version stamped on every record so analysis knows what ran;
 *  - a research-safe export that cannot leak household content.
 *
 * This module is deliberately pure and local-only: it consumes the review
 * pulse records already on the device and produces gated conclusions plus an
 * export schema. It never sees item text and never uploads anything.
 *
 * What this CANNOT do (documented, not hidden):
 *  - it cannot prove causation; at best it shows within-household change
 *    alongside the intervention over time;
 *  - single-household samples describe that household only;
 *  - people who stop answering drop out of the comparison, and no imputation
 *    can fully undo that bias.
 */

/** Version of this outcome protocol. Bump when questions or gates change. */
export const STUDY_VERSION = "noticed-review-v1";
/** Version of the pattern engine whose output the review displays. */
export const PATTERN_ENGINE_VERSION = "patterns-v3";

/**
 * Classify one pulse record's evidence state for a week identified by its
 * canonical key ("YYYY-MM-DD" of the Sunday starting the week, local time).
 *
 * Missing data is preserved as missing. The three states are deliberately
 * distinct because collapsing them fabricates results:
 *   answered   — the household completed the check-in that week
 *   skipped    — the review was opened but no answers were given
 *   notOpened  — the review was never opened that week
 */
export function classifyWeek(records, weekKey) {
  const record = (Array.isArray(records) ? records : []).find(
    (r) => r.week === weekKey,
  );
  if (!record) return { week: weekKey, state: "notOpened" };
  if (typeof record.clarity === "number") {
    return {
      week: weekKey,
      state: "answered",
      clarity: record.clarity,
      followThrough: record.followThrough ?? null,
      awarenessCorrect:
        typeof record.awarenessCorrect === "boolean"
          ? record.awarenessCorrect
          : null,
    };
  }
  return { week: weekKey, state: "skipped" };
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function formatKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Next Sunday-start week key, computed in local civil time so daylight-
 *  saving transitions step exactly one week, never six or eight days. */
function nextWeekKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return formatKey(new Date(y, m - 1, d + 7));
}

function weekStartKeyOf(ms) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - date.getDay());
  return formatKey(date);
}

/**
 * Build the prospective week sequence for a household: every Sunday-start
 * week from the first recorded activity through `now`, each classified.
 */
export function buildStudyTimeline(records, now = new Date()) {
  const at = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) return { studyVersion: STUDY_VERSION, weeks: [] };

  const keys = list
    .map((r) => (typeof r.week === "string" ? r.week : ""))
    .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key));
  if (keys.length === 0) return { studyVersion: STUDY_VERSION, weeks: [] };

  // ISO week keys sort lexicographically; the last key is the latest week.
  let key = keys.reduce((a, b) => (a < b ? a : b));
  const currentKey = weekStartKeyOf(at.getTime());

  const weeks = [];
  while (true) {
    weeks.push(classifyWeek(list, key));
    if (key >= currentKey) break;
    key = nextWeekKey(key);
  }
  return { studyVersion: STUDY_VERSION, weeks };
}

/**
 * Sample-size gates. Chosen so early movement can be named without being
 * celebrated:
 *   0–2 answered weeks  → notEnoughHistory
 *   3–5 answered weeks  → earlyPatternOnly
 *   6+ answered weeks   → longitudinalSummary
 */
export const GATE_THRESHOLDS = { earlyPatternOnly: 3, longitudinalSummary: 6 };

export function gateFor(answeredCount) {
  if (answeredCount < GATE_THRESHOLDS.earlyPatternOnly)
    return "notEnoughHistory";
  if (answeredCount < GATE_THRESHOLDS.longitudinalSummary)
    return "earlyPatternOnly";
  return "longitudinalSummary";
}

/**
 * The honest conclusion for a timeline. Returns one of:
 *   notEnoughData | earlyPatternOnly | supported | notSupported | inconclusive
 *
 * "supported"/"notSupported" require the longitudinal gate AND consistent
 * movement across BOTH primary self-reports from baseline to latest. A single
 * question moving is inconclusive, by design. These describe within-
 * household change alongside the intervention; they are not causal claims.
 */
export function conclude(timeline) {
  const weeks = timeline?.weeks ?? [];
  const answered = weeks.filter((w) => w.state === "answered");
  const gate = gateFor(answered.length);

  if (gate === "notEnoughHistory") return "notEnoughData";
  if (gate === "earlyPatternOnly") return "earlyPatternOnly";

  const first = answered[0];
  const latest = answered[answered.length - 1];
  const clarityImproved =
    typeof first.clarity === "number" && latest.clarity > first.clarity;
  const followThroughImproved =
    typeof first.followThrough === "number" &&
    latest.followThrough > first.followThrough;

  if (clarityImproved && followThroughImproved) return "supported";
  if (!clarityImproved && !followThroughImproved) return "notSupported";
  return "inconclusive";
}

/**
 * Human sentence for the conclusion — descriptive, never causal.
 */
export function describeConclusion(conclusion) {
  switch (conclusion) {
    case "notEnoughData":
      return "Not enough check-ins yet to say anything about change.";
    case "earlyPatternOnly":
      return "Early days — this is a hint, not a result.";
    case "supported":
      return "Over your answered weeks, both clarity and follow-through were rated higher recently than at baseline.";
    case "notSupported":
      return "Across your answered weeks, ratings have not moved upward.";
    default:
      return "The signals point in different directions — not conclusive.";
  }
}

/**
 * Research-safe export. Structurally private: every field below is an
 * explicit whitelist pick — arbitrary properties on records or options can
 * never reach the payload, and no caller spread exists at all.
 *
 * Per answered week, the versions stamped at submission time are preserved
 * verbatim; weeks recorded before version stamping report "legacy" rather
 * than borrowing today's constants.
 */
export function buildResearchExport(pulseRecords, now = new Date()) {
  const timeline = buildStudyTimeline(pulseRecords, now);
  const when = now instanceof Date && !Number.isNaN(now) ? now : new Date();
  const answeredCount = timeline.weeks.filter(
    (w) => w.state === "answered",
  ).length;
  return {
    schemaVersion: 2,
    studyVersion: STUDY_VERSION,
    patternEngineVersion: PATTERN_ENGINE_VERSION,
    generatedAt: new Date(when).toISOString(),
    weeks: timeline.weeks.map((week) => {
      if (week.state !== "answered") {
        return {
          week: week.week,
          state: week.state,
          clarity: null,
          followThrough: null,
          awarenessCorrect: null,
          studyVersion: null,
          pulseQuestionVersion: null,
          patternEngineVersion: null,
        };
      }
      const record = (Array.isArray(pulseRecords) ? pulseRecords : []).find(
        (r) => r.week === week.week,
      );
      return {
        week: week.week,
        state: week.state,
        clarity: week.clarity,
        followThrough: week.followThrough,
        awarenessCorrect: week.awarenessCorrect,
        // History keeps the engines that produced it; never today's constants.
        studyVersion:
          typeof record?.studyVersion === "string"
            ? record.studyVersion
            : "legacy",
        pulseQuestionVersion:
          typeof record?.pulseQuestionVersion === "string"
            ? record.pulseQuestionVersion
            : "legacy",
        patternEngineVersion:
          typeof record?.patternEngineVersion === "string"
            ? record.patternEngineVersion
            : "legacy",
      };
    }),
    summary: {
      eligibleWeeks: timeline.weeks.length,
      answeredWeeks: answeredCount,
      skippedWeeks: timeline.weeks.filter((w) => w.state === "skipped").length,
      notOpenedWeeks: timeline.weeks.filter((w) => w.state === "notOpened")
        .length,
    },
    gate: gateFor(answeredCount),
    conclusion: conclude(timeline),
  };
}
