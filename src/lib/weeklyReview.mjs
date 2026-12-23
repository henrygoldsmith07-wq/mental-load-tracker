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
  openLooseEnds,
  unresolvedLoad,
} from "./loadState.mjs";
import { buildMonthlyReview } from "./patterns.mjs";
import { buildRhythms, sameResponsibility, weekKeyOf, weekdayName } from "./rhythm.mjs";
import { detectDrift, RESPONSIBILITY_MAX_DAYS_SINCE } from "./responsibilities.mjs";
import { summarizeWeek } from "./weekly.mjs";

/** How many recurrences the review will name at most. */
export const COMING_BACK_LIMIT = 3;
/** How many changes the closing step will suggest at most. */
export const NEXT_WEEK_LIMIT = 3;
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
export function buildWhatWasInvisible(items, members = null, now = new Date(), carries = []) {
  // `now` was previously hardcoded to the real clock, which made the exported
  // `buildWeeklyReview(items, now, members)` not a function of its `now`
  // argument and this step untestable with a fixed clock — the one thing the
  // module header promises. It also made step 3 disagree with step 4 about
  // the same history whenever they crossed a month boundary.
  // Carries reach the monthly review for the same reason they reach the
  // conversation prompt: a responsibility somebody has already said is on them
  // is settled, so step 3 must not call it unresolved while step 2 counts it
  // as carried.
  const review = buildMonthlyReview(items, now, members, carries);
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
 *
 * A responsibility somebody has already said is on them is settled, so it is
 * neither a loose end nor something to ask about sharing. Without the carries
 * this prompt asked "what would make it stick?" about the very responsibility
 * the closing step excludes as agreed — two verdicts about one arrangement,
 * two lines apart on the same screen. Matched through `sameResponsibility`,
 * the one matcher the load panel and the drift engine use.
 */
export function buildConversationPrompt(items, now = new Date(), carries = []) {
  const claimed = (Array.isArray(carries) ? carries : []).filter(
    (carry) => carry && typeof carry.label === "string" && carry.carried_by_user_id,
  );
  const comingBack = buildWhatComesBack(items, now).filter(
    (rhythm) => !claimed.some((carry) => sameResponsibility(carry.label, rhythm.label)),
  );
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
export function buildWhatIsStillOpen(items, now = new Date(), carries = []) {
  const load = unresolvedLoad(items, now, carries);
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
export function buildRedistribution(items, now = new Date(), carries = []) {
  return buildRedistributionPrompt(items, now, carries);
}

/**
 * Step 7 — what should we change next week?
 *
 * The review so far is descriptive: it names what happened, what is open, what
 * keeps returning. That is the first half of noticing. The second half is a
 * household deciding to do something different, and without a step that asks,
 * the review is a report card — which is precisely the thing a couple stops
 * opening because it has become a verdict.
 *
 * Three rules, and they are the whole design:
 *
 *   1. **It asks; it never assigns.** There is no candidate here with somebody's
 *      name on it. Every candidate is a thing the household could take on
 *      *themselves*, because that is the only action this product offers and
 *      also the only one that is honest — nobody can be made to agree they do
 *      the bins.
 *   2. **Every candidate carries its evidence.** A candidate is never a bare
 *      suggestion. It states the measured fact that produced it, so the
 *      household can agree or disagree with the reasoning rather than with a
 *      verdict. A list of things with no reasons would be an instruction.
 *   3. **Silence is a valid ending.** When the record holds nothing worth
 *      changing, this returns no candidates and the step says so. A weekly
 *      ritual that always finds something to complain about is a ritual people
 *      stop doing.
 *
 * The candidates come only from what the earlier steps already established:
 * a responsibility nobody has ever said is on them, an open thing with nobody
 * on it, or somebody carrying something that has stopped appearing. It never
 * introduces a new finding of its own.
 *
 * @param {Array<object>} items confirmed captures
 * @param {Array<{label: string, carried_by_user_id: string}>} [carries]
 * @param {{now?: Date, members?: Array<unknown>, viewerId?: string|null}} [options]
 * @returns {{id: string, question: string, sentence: string, candidates: Array<object>}}
 */
export function buildNextWeekChange(items, carries = [], options = {}) {
  const now = options.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  const list = Array.isArray(items) ? items : [];
  const held = Array.isArray(carries) ? carries : [];
  const candidates = [];

  // Read here, and passed only to `detectDrift`, which refuses outright for a
  // household of one. That is the correct split: the drift candidates are
  // COMPARATIVE and need two people to compare, while the other two kinds are
  // actions a single person can already take alone — so gating all three on
  // member count would silence the part of this feature that still works solo.
  const members = Array.isArray(options.members) ? options.members : [];

  // 1. A standing responsibility nobody has claimed. The strongest candidate
  //    available, because it is the one where the absence is unambiguous: the
  //    household has seen this many times and has never once said whose it is.
  for (const observation of detectDrift(list, held, { now, members }).observations) {
    candidates.push({
      id: `change:${observation.id}`,
      kind: "responsibility",
      label: observation.label,
      // The evidence, as a fact, carried alongside so a surface never has to
      // reconstruct the reasoning that produced this suggestion.
      //
      // "over N weeks", matching `describeDrift` and matching what `weeksSeen`
      // actually counts: DISTINCT weeks, not consecutive ones. "weeks running"
      // was the stronger and wrong claim — it would assert a streak the record
      // cannot support, on the one sentence a household is most likely to argue
      // with.
      because: `Nobody has said who has it, and it has come up over ${observation.weeksSeen} weeks.`,
      action: "carry",
    });
  }

  // 2. The oldest open thing with nobody on it. Ordered oldest-first by
  //    `openLooseEnds`, because the thing that has waited longest is the one
  //    worth a look.
  for (const row of openLooseEnds(list, now)) {
    if (row.carriedByUserId) continue;
    // A responsibility carry is BROADER than one row. If the household has
    // said "household supplies are mine", then this particular supply run is
    // not an unclaimed thing waiting for somebody — it is the agreed shape of
    // a standing job. Skipping it here is what stops the review telling a
    // household that has genuinely agreed something to renegotiate it every
    // single week.
    if (held.some((carry) => sameResponsibility(carry.label, String(row.text ?? "")))) continue;
    candidates.push({
      id: `change:${row.id}`,
      kind: "item",
      label: row.text,
      because: row.agePhrase
        ? // `agePhrase` already reads "for 5 weeks" or "since yesterday", so
          // prefixing it with "for" produced "open for for 5 weeks".
          `Open, with nobody on it, ${row.agePhrase}.`
        : "Open, with nobody on it.",
      action: "carry",
    });
  }

  // 3. Somebody carrying a standing responsibility that has not appeared lately.
  //    This is the one candidate that is about putting something DOWN, and it
  //    matters more than it looks: without it, "take on more" is the only move
  //    the product ever offers, which quietly rewards whoever is already behind.
  if (options.viewerId) {
    for (const carry of held) {
      if (carry.carried_by_user_id !== options.viewerId) continue;
      // A standing responsibility comes back as a NEW row each time, which is
      // then marked done. Looking only at open rows therefore read a healthy,
      // active job as "has not come up in a while" and offered to put it down.
      // Judge by when it was last noticed, whatever its resolved state, using
      // the same window the drift engine uses for a standing responsibility.
      const windowMs = RESPONSIBILITY_MAX_DAYS_SINCE * 86_400_000;
      const stillComing = list.some((item) => {
        if (!sameResponsibility(carry.label, String(item?.text ?? ""))) return false;
        const seen = new Date(item?.created_at ?? "");
        if (Number.isNaN(seen.getTime())) return false;
        return now.getTime() - seen.getTime() <= windowMs;
      });
      if (stillComing) continue;
      candidates.push({
        id: `change:release:${carry.label}`,
        kind: "release",
        label: carry.label,
        because: "You have said you have it, and it has not come up in a while.",
        action: "release",
      });
    }
  }

  const limited = candidates.slice(0, NEXT_WEEK_LIMIT);
  const sentence =
    limited.length === 0
      ? "Nothing in the record looks worth changing this week. That is a real answer."
      : limited.length === 1
        ? "One thing looks worth a deliberate change next week."
        : `${limited.length} things look worth a deliberate change next week.`;

  return {
    id: "next-week-change",
    question: "What should we change next week?",
    sentence,
    candidates: limited,
  };
}

/**
 * The whole review, each step of which may honestly be empty.
 *
 * @param {Array<object>} items confirmed captures
 * @param {Date} [now]
 * @param {Array<{user_id: string, display_name: string}>} [members]
 * @param {{carries?: Array<object>, viewerId?: string|null}} [options]
 */
export function buildWeeklyReview(items, now = new Date(), members = null, options = {}) {
  const carries = options.carries ?? [];
  const happened = buildWhatHappened(items, now);
  const stillOpen = buildWhatIsStillOpen(items, now, carries);
  const invisible = buildWhatWasInvisible(items, members, now, carries);
  const comingBack = buildWhatComesBack(items, now);
  const nextUp = buildWhatMaySurfaceNext(items, now);
  const conversation = buildConversationPrompt(items, now, carries);
  const redistribution = buildRedistribution(items, now, carries);
  // The closing step, and the only one that asks for a decision rather than
  // reporting a finding. It needs the carries because a responsibility somebody
  // has already said is on them is not a thing to change.
  const nextWeek = buildNextWeekChange(items, carries, {
    now,
    members: members ?? [],
    viewerId: options.viewerId ?? null,
  });

  return {
    weekKey: weekKeyOf(now),
    happened,
    stillOpen,
    invisible,
    comingBack,
    nextUp,
    conversation,
    redistribution,
    nextWeek,
    // True when the review has anything at all to say beyond step 1. Used to
    // render a single quiet line instead of six empty sections.
    hasReflection:
      invisible.hasAnything ||
      comingBack.length > 0 ||
      nextUp.length > 0 ||
      stillOpen.hasAnything ||
      redistribution !== null ||
      nextWeek.candidates.length > 0,
  };
}
