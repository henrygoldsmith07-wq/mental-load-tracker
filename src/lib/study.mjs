/**
 * Prospective validation layer for Noticed's weekly review.
 *
 * noticed-review-v4: the PRE-REVEAL AWARENESS PROBE is the primary outcome.
 * Self-reported clarity/follow-through are secondary. Evidence is reported
 * in three separate lanes — objectiveAwareness, subjectiveClarity,
 * subjectiveFollowThrough — plus an overall consistency label. Lanes never
 * collapse into one ambiguous verdict, and the primary gate depends on the
 * number of ANSWERED PROBES, not self-reports: six self-report weeks with
 * zero probes cannot support the primary outcome.
 *
 * Longitudinal use: every eligible observation participates. Probes split
 * into early/late halves (accuracies compared); ordinal self-reports compare
 * early-half vs late-half means descriptively, never as percentages. One
 * anomalous latest week therefore cannot dominate.
 *
 * Privacy: pure, local-only, whitelist export. Household content structurally
 * cannot enter it. Uncontrolled data describes change alongside the
 * intervention — it never supports causal claims.
 */

import { weekKeyOf } from "./rhythm.mjs";

/** v4 moves household randomisation to a household-authoritative backend
 *  table (one immutable arm per household); participant ids are personal.
 *  v1/v2/v3-era records keep their own stamps, analysable as-is. */
export const STUDY_VERSION = "noticed-review-v4";
export const PATTERN_ENGINE_VERSION = "patterns-v3";
/**
 * awareness-v3: the household-level probe was re-worded, because its old
 * wording ("which responsibility has needed the most reminders") asserted a
 * causal claim the board cannot see. The board records that a responsibility
 * was captured repeatedly; it does not record that anybody forgot it, and it
 * does not record who did the work.
 *
 * v3 also adds the attributed-doer probe, the one probe whose ground truth is
 * genuinely valid: it is drawn only from items the household itself
 * attributed, because in that case somebody actually said who did it.
 *
 * Bumped rather than silently changed, so pre-v3 answers are never read as if
 * they were answers to a different question.
 */
export const AWARENESS_QUESTION_VERSION = "awareness-v3";

/** Primary gate: minimum ANSWERED probes, split across two windows. */
export const PRIMARY_MIN_PROBES = 4;
export const PROBE_WINDOW_MIN = 2;
/**
 * Secondary descriptive summaries need this many answered self-reports.
 *
 * Four, not three: the halves are 2 and 2, so the late verdict rests on at
 * least two weeks. With three, the late half was a single week and one
 * anomalous answer decided the direction outright — the exact false pattern
 * this layer exists to avoid.
 */
export const SECONDARY_MIN_WEEKS = 4;

/**
 * Classify one week's evidence states. Missing stays missing:
 *   selfReport: answered | skipped | notOpened
 *   probe:      answered | skipped(participant declined) | notOffered
 *               (no valid question — ambiguous ground truth is NOT decline)
 */
export function classifyWeek(records, weekKey) {
  const record = (Array.isArray(records) ? records : []).find(
    (r) => r.week === weekKey,
  );
  if (!record) {
    return {
      week: weekKey,
      state: "notOpened",
      selfReport: "notOpened",
      probe: "notOffered",
      clarity: null,
      followThrough: null,
      awarenessCorrect: null,
    };
  }
  const openedOrSettled = Boolean(record.openedAt || record.skippedAt);
  const selfReport =
    typeof record.clarity === "number"
      ? "answered"
      : openedOrSettled
        ? "skipped"
        : "notOpened";
  let probe;
  if (typeof record.awarenessCorrect === "boolean") probe = "answered";
  else if (record.awarenessOffered === true) probe = "skipped";
  // No quiz generated (ambiguous ground truth / legacy) is not a decline.
  else probe = "notOffered";
  return {
    week: weekKey,
    state: selfReport,
    selfReport,
    probe,
    clarity: typeof record.clarity === "number" ? record.clarity : null,
    followThrough:
      typeof record.followThrough === "number" ? record.followThrough : null,
    awarenessCorrect:
      typeof record.awarenessCorrect === "boolean"
        ? record.awarenessCorrect
        : null,
    studyVersion:
      typeof record.studyVersion === "string" ? record.studyVersion : "legacy",
    patternEngineVersion:
      typeof record.patternEngineVersion === "string"
        ? record.patternEngineVersion
        : "legacy",
  };
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function formatKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function nextWeekKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return formatKey(new Date(y, m - 1, d + 7));
}

export function buildStudyTimeline(records, now = new Date()) {
  const at = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0)
    return { studyVersion: STUDY_VERSION, weeks: [] };

  const keys = list
    .map((r) => (typeof r.week === "string" ? r.week : ""))
    .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key));
  if (keys.length === 0) return { studyVersion: STUDY_VERSION, weeks: [] };

  let key = keys.reduce((a, b) => (a < b ? a : b));
  const currentKey = weekKeyOf(at.getTime());

  const weeks = [];
  while (true) {
    weeks.push(classifyWeek(list, key));
    if (key >= currentKey) break;
    key = nextWeekKey(key);
  }
  return { studyVersion: STUDY_VERSION, weeks };
}

function splitHalves(values) {
  const cut = Math.ceil(values.length / 2);
  return [values.slice(0, cut), values.slice(cut)];
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

function direction(lateMean, earlyMean) {
  if (lateMean > earlyMean) return "improved";
  if (lateMean < earlyMean) return "worsened";
  return "unchanged";
}

/**
 * The three evidence lanes plus an overall consistency label.
 *
 * objectiveAwareness uses EVERY answered probe, gated on probe count
 * (PRIMARY_MIN_PROBES, halves >= PROBE_WINDOW_MIN) — self-report volume can
 * never satisfy it. Secondary lanes use early/late-half mean movement over
 * answered ordinal self-reports and stay descriptive.
 *
 * Verdict vocabulary per lane: improved | unchanged | worsened |
 * earlyPatternOnly | insufficient. Overall: consistent | mixed |
 * insufficient — "consistent" additionally requires the objective lane to be
 * decisive; disagreement between lanes is always visible, never averaged away.
 */
export function analyseEvidence(timeline) {
  const weeks = timeline?.weeks ?? [];
  const answeredSelfReports = weeks.filter(
    (w) => w.selfReport === "answered",
  );
  const probes = weeks.filter((w) => w.probe === "answered");
  const probesOffered = weeks.filter(
    (w) => w.probe === "answered" || w.probe === "skipped",
  ).length;

  // --- primary: objective awareness -------------------------------------
  let objective;
  if (
    probes.length < PRIMARY_MIN_PROBES ||
    splitHalves(probes.map(() => 1))[0].length < PROBE_WINDOW_MIN ||
    probes.length - Math.ceil(probes.length / 2) < PROBE_WINDOW_MIN
  ) {
    objective = {
      verdict: "insufficient",
      probesAnswered: probes.length,
      probesOffered,
      reason:
        probes.length < PRIMARY_MIN_PROBES
          ? "fewer than the minimum answered awareness probes"
          : "too few probes in one window",
    };
  } else {
    const [early, late] = splitHalves(
      probes.map((p) => (p.awarenessCorrect ? 1 : 0)),
    );
    const earlyAcc = mean(early);
    const lateAcc = mean(late);
    objective = {
      verdict: direction(lateAcc, earlyAcc),
      probesAnswered: probes.length,
      probesOffered,
      earlyAccuracy: earlyAcc,
      lateAccuracy: lateAcc,
      difference: lateAcc - earlyAcc,
    };
  }

  // --- secondary: ordinal self-reports (descriptive) ---------------------
  function secondary(field) {
    if (answeredSelfReports.length === 0)
      return { verdict: "insufficient", weeks: 0 };
    if (answeredSelfReports.length < SECONDARY_MIN_WEEKS)
      return {
        verdict: "earlyPatternOnly",
        weeks: answeredSelfReports.length,
      };
    const [earlyW, lateW] = splitHalves(answeredSelfReports);
    const earlyMean = mean(
      earlyW.map((w) => w[field]).filter((v) => v !== null),
    );
    const lateMean = mean(
      lateW.map((w) => w[field]).filter((v) => v !== null),
    );
    return {
      verdict: direction(lateMean, earlyMean),
      weeks: answeredSelfReports.length,
      earlyMean,
      lateMean,
    };
  }
  const subjectiveClarity = secondary("clarity");
  const subjectiveFollowThrough = secondary("followThrough");

  // --- overall -----------------------------------------------------------
  let overall;
  if (objective.verdict === "insufficient") overall = "insufficient";
  else {
    const dirs = [
      objective.verdict !== "unchanged" ? objective.verdict : null,
      subjectiveClarity.verdict !== "unchanged" &&
      subjectiveClarity.verdict !== "earlyPatternOnly"
        ? subjectiveClarity.verdict
        : null,
      subjectiveFollowThrough.verdict !== "unchanged" &&
      subjectiveFollowThrough.verdict !== "earlyPatternOnly"
        ? subjectiveFollowThrough.verdict
        : null,
    ].filter(Boolean);
    const hasImproved = dirs.includes("improved");
    const hasWorsened = dirs.includes("worsened");
    overall =
      hasImproved && hasWorsened
        ? "mixed"
        : hasImproved || hasWorsened
          ? "consistent"
          : "insufficient";
  }

  return {
    objectiveAwareness: objective,
    subjectiveClarity,
    subjectiveFollowThrough,
    overall,
  };
}

/**
 * Back-compatible single-label view of the evidence, derived strictly from
 * analyseEvidence: the objective lane leads; self-reports can never upgrade
 * an insufficient primary outcome, and disagreement yields "mixed".
 */
export function conclude(timeline) {
  const evidence = analyseEvidence(timeline);
  const o = evidence.objectiveAwareness.verdict;
  const s = evidence.subjectiveClarity.verdict;
  if (evidence.overall === "insufficient") {
    const anyData =
      evidence.objectiveAwareness.probesAnswered > 0 ||
      answeredCount(evidence) > 0;
    return anyData && (o !== "insufficient" || s !== "insufficient")
      ? "earlyPatternOnly"
      : "notEnoughData";
  }
  if (evidence.overall === "mixed") return "inconclusive";
  return o === "improved" ? "supported" : o === "worsened" ? "notSupported" : "inconclusive";

  function answeredCount(ev) {
    return ev.subjectiveClarity.weeks ?? 0;
  }
}

export function describeConclusion(conclusion) {
  switch (conclusion) {
    case "notEnoughData":
      return "Not enough check-ins yet to say anything about change.";
    case "earlyPatternOnly":
      return "Early days — this is a hint, not a result.";
    case "supported":
      return "Objective awareness probes improved from the earlier to the later half of your answered weeks.";
    case "notSupported":
      return "Objective awareness probes were more accurate earlier than recently.";
    default:
      return "The measures disagree or did not move — not conclusive.";
  }
}

const str = (v, max = 64) =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : null;

/**
 * Research-safe export. Fixed whitelist; arbitrary caller fields structurally
 * cannot enter. Optional opaque study identifiers (participant/household/arm)
 * are validated strings — never household content.
 */
export function buildResearchExport(pulseRecords, now = new Date(), meta = {}) {
  const timeline = buildStudyTimeline(pulseRecords, now);
  const evidence = analyseEvidence(timeline);
  return {
    schemaVersion: 3,
    studyVersion: STUDY_VERSION,
    patternEngineVersion: PATTERN_ENGINE_VERSION,
    awarenessQuestionVersion: AWARENESS_QUESTION_VERSION,
    generatedAt: new Date(
      now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date(),
    ).toISOString(),
    participantId: str(meta.participantId),
    householdId: str(meta.householdId),
    arm: str(meta.arm),
    weeks: timeline.weeks.map((week) => ({
      week: week.week,
      state: week.state,
      selfReport: week.selfReport,
      probe: week.probe,
      clarity: week.clarity,
      followThrough: week.followThrough,
      awarenessCorrect: week.awarenessCorrect,
      studyVersion: week.studyVersion,
      patternEngineVersion: week.patternEngineVersion,
    })),
    summary: {
      eligibleWeeks: timeline.weeks.length,
      selfReportAnsweredWeeks: timeline.weeks.filter(
        (w) => w.selfReport === "answered",
      ).length,
      probeOfferedWeeks: timeline.weeks.filter(
        (w) => w.probe === "answered" || w.probe === "skipped",
      ).length,
      probeAnsweredWeeks: timeline.weeks.filter(
        (w) => w.probe === "answered",
      ).length,
      probeCorrectCount: timeline.weeks.filter(
        (w) => w.awarenessCorrect === true,
      ).length,
      skippedWeeks: timeline.weeks.filter((w) => w.state === "skipped").length,
      notOpenedWeeks: timeline.weeks.filter((w) => w.state === "notOpened")
        .length,
    },
    evidence,
  };
}

/**
 * Study-level aggregate over privacy-safe exports. Participants and
 * households are counted separately (partners are correlated, not
 * independent); no efficacy claim is produced here.
 */
export function aggregateStudyExports(exports_) {
  const list = Array.isArray(exports_) ? exports_ : [];
  const uniq = (xs) => new Set(xs.filter(Boolean)).size;
  return {
    exports: list.length,
    participants: uniq(list.map((e) => e?.participantId)),
    households: uniq(list.map((e) => e?.householdId)),
    armSizes: list.reduce((acc, e) => {
      if (e?.arm) acc[e.arm] = (acc[e.arm] ?? 0) + 1;
      return acc;
    }, {}),
    probeAnsweredWeeks: list.reduce(
      (sum, e) => sum + (e?.summary?.probeAnsweredWeeks ?? 0),
      0,
    ),
    selfReportAnsweredWeeks: list.reduce(
      (sum, e) => sum + (e?.summary?.selfReportAnsweredWeeks ?? 0),
      0,
    ),
    missingness: list.reduce(
      (acc, e) => {
        acc.skipped += e?.summary?.skippedWeeks ?? 0;
        acc.notOpened += e?.summary?.notOpenedWeeks ?? 0;
        return acc;
      },
      { skipped: 0, notOpened: 0 },
    ),
    note: "descriptive registry only — efficacy analysis requires the pre-specified multi-household design (docs/eval-protocol.md)",
  };
}
