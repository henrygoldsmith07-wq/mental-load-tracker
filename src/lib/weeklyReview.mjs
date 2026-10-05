/**
 * The one weekly review.
 *
 * Noticed used to ship four or five independent analytics cards — a digest, a
 * memory ritual, a forecast, a kind-of-work breakdown, monthly patterns. Each
 * was defensible alone and together they read as a dashboard, which is the one
 * thing this product must never be. This module derives the content of a
 * single guided narrative instead:
 *
 *   1. What happened        what entered the shared board this week
 *   2. What is still open   the WHOLE unresolved pile, of any age, split by
 *                            whether anyone has said they are on it — the seed
 *                            of any fair redistribution
 *   3. What may have been invisible   one or two observations, only when
 *                                     the evidence is actually strong enough
 *   4. What keeps coming back         recurring responsibilities, in the
 *                                     household's own words
 *   5. What may surface next          high-confidence look-ahead only
 *   6. A conversation prompt          one neutral thing to talk about, plus a
 *                                     redistribution question when something
 *                                     is genuinely unheld
 *
 * Two rules shape every step. Silence is preferable to a weak insight: a step
 * with thin evidence is empty and says so, rather than filling the space. And
 * no step may claim who is DOING work — that needs
 * `attributionEvidence(...).canComparePeople`, which only the optional
 * attribution field can satisfy.
 *
 * Every step derives from the shared rhythm engine (`rhythm.mjs`), so this
 * review cannot call two captures one responsibility while the forecast calls
 * them two. Confidence scores stay internal: the copy says "appeared in three
 * different weeks", never "confidence 0.82".
 *
 * Free of I/O and React so `node --test` can exercise it with a fixed clock.
 */

import { attributionEvidence, createDoerResolver, describeAttribution } from "./attribution.mjs";
import { forecastUpcomingWork } from "./forecast.mjs";
import {
  buildRedistributionPrompt,
  describeUnresolvedLoad,
  unresolvedLoad,
} from "./loadState.mjs";
import { buildMonthlyReview } from "./patterns.mjs";
import { buildRhythms, weekKeyOf, weekdayName } from "./rhythm.mjs";
import { summarizeWeek } from "./weekly.mjs";

/** How many recurrences the review will name at most. */
export const COMING_BACK_LIMIT = 3;
/** A rhythm has to have been seen in this many separate weeks to be named. */
export const COMING_BACK_MIN_WEEKS = 2;
/** Look-ahead needs this much repetition before it is worth saying. */
export const NEXT_UP_MIN_WEEKS = 3;
/** And this much weekday regularity to be called high-confidence. */
export const NEXT_UP_MIN_CONSISTENCY = 0.75;

function plural(count, one, many) {
  return count === 1 ? one : many;
}

/**
 * Step 1 — what happened.
 *
 * Counts only what the record holds: captures created this week, and items
 * marked done this week. "Marked done", never "handled": the record says who
 * marked it, which is not who did it.
 *
 * `stillOpen` is deliberately NOT the household's open load. It counts only
 * this week's captures that are unresolved, and it is labelled that way in the
 * copy (`thisWeekOpen`) because reading it as "N still are open" understated
 * every backlog older than seven days — a household could carry a pile of
 * week-old loose ends and be told the board was nearly clear. The real
 * unresolved load, counted across all ages, comes from `unresolvedLoad()`.
 */
export function buildWhatHappened(items, now = new Date()) {
  const summary = summarizeWeek(items, now);
  const counts = {
    noticed: summary.noticed,
    markedDone: summary.resolved,
    thisWeekOpen: summary.stillOpen,
    recurring: summary.recurring,
  };
  const headline =
    summary.noticed === 0 && summary.resolved === 0
      ? null
      : `${summary.noticed} ${plural(summary.noticed, "thing", "things")} entered the board this week, and ${summary.resolved} ${plural(summary.resolved, "was", "were")} marked done.`;
  return {
    ...counts,
    headline,
    themes: summary.themes.slice(0, 2),
    hasData: summary.noticed > 0 || summary.resolved > 0,
  };
}

/**
 * Step 3 — what may have been invisible.
 *
 * Only the observations that clear their own evidence bar. The attribution
 * sentence is the one place the review may speak about who did work, and only
 * when the household attributed enough items to two people. Everything else in
 * this step describes the shape of the week, never a verdict about a person.
 */
export function buildWhatWasInvisible(items, members = null, now = new Date()) {
  // `now` was previously hardcoded to the real clock, which made the exported
  // `buildWeeklyReview(items, now, members)` not a function of its `now`
  // argument and this step untestable with a fixed clock — the one thing the
  // module header promises. It also made step 3 disagree with step 4 about
  // the same history whenever they crossed a month boundary.
  const review = buildMonthlyReview(items, now, members);
  const attribution = attributionEvidence(items, createDoerResolver(members));
  const attributionSummary = describeAttribution(attribution);

  // One or two observations at most, strongest first, and nothing at all when
  // the evidence is thin. The insight list is already gated on evidence, so
  // taking the head of it is the whole selection rule.
  const observations = (review.insights ?? [])
    .filter((insight) => insight.kind !== "attributed-doing")
    .slice(0, 2)
    .map((insight) => ({ id: insight.id, sentence: insight.sentence, starter: insight.starter }));

  return {
    observations,
    attributionSummary,
    canComparePeople: Boolean(attribution.canComparePeople),
    hasAnything: observations.length > 0 || attributionSummary !== null,
  };
}

/**
 * Step 4 — what keeps coming back.
 *
 * Recurring responsibilities, named the way the household would recognise
 * them: "Laundry planning has appeared in 3 different weeks." Never the
 * algorithmic phrasing — the internal confidence score stays exactly that.
 */
export function buildWhatComesBack(items, now = new Date()) {
  return buildRhythms(items, { now, minCaptures: 2 })
    .filter((rhythm) => rhythm.weeksSeen >= COMING_BACK_MIN_WEEKS)
    .slice(0, COMING_BACK_LIMIT)
    .map((rhythm) => ({
      id: rhythm.id,
      label: rhythm.label,
      times: rhythm.occurrences,
      weeks: rhythm.weeksSeen,
      // Plain language, no score: the household reads a count of weeks, not a
      // probability. Confidence is deliberately absent from the type below.
      sentence: `${rhythm.label} has appeared in ${rhythm.weeksSeen} different ${plural(rhythm.weeksSeen, "week", "weeks")}.`,
      stillOpen: rhythm.stillOpen,
      bounced: rhythm.reopenedAfterDone > 0,
      typicalDay: weekdayName(rhythm.typicalWeekday),
    }));
}

/**
 * Step 5 — what may surface next.
 *
 * High confidence only. A rhythm that recurred but lands irregularly is not
 * worth a look-ahead — that would be an invented deadline, and the product
 * never creates one. Nothing is assigned, added, or sent.
 */
export function buildWhatMaySurfaceNext(items, now = new Date()) {
  return forecastUpcomingWork(items, now)
    .filter((entry) => entry.weeksSeen >= NEXT_UP_MIN_WEEKS && entry.consistency >= NEXT_UP_MIN_CONSISTENCY)
    .slice(0, 2)
    .map((entry) => ({
      id: entry.id,
      label: entry.label,
      when: entry.typicalDay,
      daysUntil: entry.daysUntil,
      sentence: `${entry.label} may come up around ${entry.typicalDay} — it has shown up in ${entry.weeksSeen} different ${plural(entry.weeksSeen, "week", "weeks")}.`,
    }));
}

/**
 * Step 5 — one conversation prompt.
 *
 * Exactly one, and it is neutral: it asks, it does not conclude. When there is
 * a loose end the household keeps rediscovering, that is the most useful thing
 * to talk about. Otherwise the prompt is about the week itself — which is
 * always true and never overreaches.
 */
export function buildConversationPrompt(items, now = new Date()) {
  const comingBack = buildWhatComesBack(items, now);
  const looseEnd = comingBack.find((rhythm) => rhythm.stillOpen > 0 && rhythm.bounced);

  if (looseEnd) {
    return {
      id: `prompt:${looseEnd.id}`,
      sentence: `“${looseEnd.label}” keeps coming back without sticking. What would make it stick?`,
    };
  }
  if (comingBack.length > 0) {
    return {
      id: `prompt:${comingBack[0].id}`,
      sentence: `“${comingBack[0].label}” has come up ${comingBack[0].times} ${plural(comingBack[0].times, "time", "times")}. How does sharing it feel right now?`,
    };
  }
  return {
    id: "prompt:week",
    sentence: "What did this week feel like to carry — for each of you?",
  };
}

/**
 * Step 2 — what is still open.
 *
 * Unlike the other steps this one answers "now", not "this week". It counts
 * the WHOLE unresolved pile, whatever its age, and splits it by whether anyone
 * has declared themselves on it. That split is the seed of every fair
 * redistribution: an unheld thing is the only kind that can move, and a held
 * one is not a problem to be solved.
 *
 * Silence is the default. An empty or near-empty board says nothing rather
 * than something reassuring.
 */
export function buildWhatIsStillOpen(items, now = new Date()) {
  const load = unresolvedLoad(items, now);
  return {
    ...load,
    sentence: describeUnresolvedLoad(load),
  };
}

/**
 * Step 6 — a redistribution prompt, when there is genuinely something to move.
 *
 * Returns null unless an open item has nobody on it. It is a question about one
 * named thing, not a list of jobs handed out — and it never assigns it to
 * anyone. See `buildRedistributionPrompt`.
 */
export function buildRedistribution(items, now = new Date()) {
  return buildRedistributionPrompt(items, now);
}

/**
 * The whole review as six steps, each of which may honestly be empty.
 *
 * @param {Array<object>} items confirmed captures
 * @param {Date} [now]
 * @param {Array<{user_id: string, display_name: string}>} [members]
 */
export function buildWeeklyReview(items, now = new Date(), members = null) {
  const happened = buildWhatHappened(items, now);
  const stillOpen = buildWhatIsStillOpen(items, now);
  const invisible = buildWhatWasInvisible(items, members, now);
  const comingBack = buildWhatComesBack(items, now);
  const nextUp = buildWhatMaySurfaceNext(items, now);
  const conversation = buildConversationPrompt(items, now);
  const redistribution = buildRedistribution(items, now);

  return {
    weekKey: weekKeyOf(now),
    happened,
    stillOpen,
    invisible,
    comingBack,
    nextUp,
    conversation,
    redistribution,
    // True when the review has anything at all to say beyond step 1. Used to
    // render a single quiet line instead of six empty sections.
    hasReflection:
      invisible.hasAnything ||
      comingBack.length > 0 ||
      nextUp.length > 0 ||
      stillOpen.hasAnything ||
      redistribution !== null,
  };
}
