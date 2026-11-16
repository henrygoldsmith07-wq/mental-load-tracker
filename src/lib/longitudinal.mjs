/**
 * What the record shows over time, split by how much thinking each claim needs.
 *
 * Most mental-load tools flatten three very different kinds of statement into
 * one confident sentence. They are not the same kind of claim and they do not
 * deserve the same confidence:
 *
 *   MEASURED   a count. "8 of 11 captures were written by Alex." Nobody has to
 *              interpret anything; it is the stored rows.
 *   DERIVED    a comparison, with its method stated. "Noticing was more
 *              one-sided than in the previous four weeks." True only because of
 *              a choice — which weeks, which people — so the choice is part of
 *              the claim, not hidden behind it.
 *   OFFERED    a possibility. "That may reflect one person keeping track of
 *              more." Never asserted, always a question, and never present at
 *              all unless the fact under it holds.
 *
 * Every insight in this product is already written to one of those rules in
 * prose. This module makes the tier structural rather than a matter of care:
 * a claim carries its own `tier`, an interpretation cannot be constructed
 * without the observation beneath it, and the UI can therefore show a reader
 * exactly how much thinking went into each sentence.
 *
 * ── The hard rule ─────────────────────────────────────────────────────────
 *
 * Nothing here may become a score. Noticing balance is an evenness measure of
 * how captures were distributed — it says how lopsided the RECORD is, never how
 * much anyone did. A balance of 0.6 is not a person at 60%. It is not rendered
 * as one, it is never compared between the two partners, and a household that
 * recorded nothing produces no trend at all rather than a trend about zero.
 */

import {
  balanceFromShares,
  CLOCK_SKEW_TOLERANCE_MS,
  noticedIdentity,
  weekKeyOf,
} from "./rhythm.mjs";

/** How many weeks a longitudinal view covers. */
export const LONGITUDINAL_WEEKS = 8;

/** A trend needs this many weeks on each side before it is stated at all. */
export const LONGITUDINAL_MIN_WEEKS = 3;

/** Smallest change in evenness worth mentioning, on a 0–1 scale. */
export const BALANCE_MOVE_DELTA = 0.12;

/** Captures a single week must hold before it is treated as a week, not noise. */
export const WEEK_MIN_CAPTURES = 1;

/**
 * The three tiers, in ascending order of how much the reader has to take on
 * trust. `measure` is arithmetic, `observe` is arithmetic plus a stated method,
 * `offer` is a possibility the household can accept or reject.
 */
export const CLAIM_TIERS = ["measure", "observe", "offer"];

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Sunday-starting week label, from the one definition in the codebase. */
function weekLabelFor(date, now) {
  const key = weekKeyOf(date);
  const current = weekKeyOf(now);
  if (key === current) return "this week";
  const previous = weekKeyOf(new Date(now.getTime() - 7 * 86_400_000));
  if (key === previous) return "last week";
  return key;
}

/**
 * Collapse a history into one row per week, oldest first.
 *
 * The counting here is deliberately dull, because dull is what makes it
 * trustworthy: every non-pending row with a valid date in range is counted
 * exactly once, and nothing is normalised, weighted or smoothed. A trend built
 * on adjusted numbers cannot be checked against the record by the people it is
 * about.
 */
function indexWeeks(items, now) {
  const nowMs = now.getTime();
  const oldestMs = nowMs - LONGITUDINAL_WEEKS * 7 * 86_400_000;
  const weeks = new Map();

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.pending) continue;
    const date = validDate(item?.created_at);
    if (!date) continue;
    const ms = date.getTime();
    if (ms > nowMs + CLOCK_SKEW_TOLERANCE_MS || ms < oldestMs) continue;

    const key = weekKeyOf(date);
    const week = weeks.get(key) ?? {
      key,
      label: weekLabelFor(date, now),
      captured: 0,
      noticed: new Map(),
      markedDone: 0,
      // Captures closed by somebody other than the person who wrote them down.
      // This is the product's core claim — noticing and doing are different
      // acts — so it is counted at the one place that can see both.
      handedOver: 0,
      open: 0,
    };
    week.captured += 1;

    const identity = noticedIdentity(item);
    if (identity?.userId) {
      week.noticed.set(identity.key, {
        name: identity.name,
        userId: identity.userId,
        count: (week.noticed.get(identity.key)?.count ?? 0) + 1,
      });
    }

    if (item.resolved) {
      week.markedDone += 1;
      const noticer = item.created_by ?? null;
      const closer = item.resolved_by_user_id ?? null;
      if (noticer && closer && noticer !== closer) week.handedOver += 1;
    } else {
      week.open += 1;
    }

    weeks.set(key, week);
  }

  return [...weeks.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((week) => {
      const people = [...week.noticed.values()].sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name),
      );
      const top = people[0] ?? null;
      const topShare = top && week.captured > 0 ? top.count / week.captured : 0;
      return {
        key: week.key,
        label: week.label,
        captured: week.captured,
        markedDone: week.markedDone,
        handedOver: week.handedOver,
        open: week.open,
        people,
        topShare,
        // Evenness of the NOTICING only. Read the header before naming this a
        // balance of anything else. It takes a SHARE, not the winner's raw
        // count: passing the count clamps to 1 and calls every week one-sided.
        balance: balanceFromShares(topShare, Math.max(people.length, 1)),
      };
    });
}

/**
 * The longitudinal view.
 *
 * Three arrays, and the ordering is the point: everything in `offers` is
 * downstream of something in `observations`, which is downstream of something
 * in `facts`. A caller can render any one of them without the others and stay
 * honest, which is why they are separate rather than merged into one list with
 * a flag.
 *
 * @param {Array<object>} items
 * @param {{now?: Date, weeks?: number, attribution?: object}} [options]
 * @returns {{
 *   facts: Array<object>,
 *   observations: Array<object>,
 *   offers: Array<object>,
 *   weeks: Array<object>,
 *   hasEnoughHistory: boolean
 * }}
 */
export function buildNoticeBalance(items, options = {}) {
  const now = options.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  const list = Array.isArray(items) ? items : [];
  const weeks = indexWeeks(list, now);

  // A week with nothing in it is still a week of the record, but claiming a
  // trend across weeks where nobody captured anything would be a trend about
  // silence.
  const active = weeks.filter((week) => week.captured >= WEEK_MIN_CAPTURES);
  const recent = active.slice(-LONGITUDINAL_MIN_WEEKS);
  const prior = active.slice(-2 * LONGITUDINAL_MIN_WEEKS, -LONGITUDINAL_MIN_WEEKS);
  const hasEnoughHistory = recent.length >= LONGITUDINAL_MIN_WEEKS && prior.length >= LONGITUDINAL_MIN_WEEKS;

  const facts = buildFacts(active, recent, prior);
  const observations = hasEnoughHistory ? buildObservations(recent, prior) : [];
  const offers = buildOffers(observations, recent);

  return { facts, observations, offers, weeks, hasEnoughHistory };
}

/** Tier 1. Counts of stored rows. No comparison, no inference, no judgement. */
function buildFacts(active, recent, prior) {
  const facts = [];
  const totals = active.reduce(
    (acc, week) => {
      acc.captured += week.captured;
      acc.markedDone += week.markedDone;
      acc.handedOver += week.handedOver;
      return acc;
    },
    { captured: 0, markedDone: 0, handedOver: 0 },
  );

  if (totals.captured > 0) {
    facts.push({
      id: "captures-total",
      tier: "measure",
      label: "Captures recorded",
      value: totals.captured,
      detail: `${totals.markedDone} marked done, ${totals.handedOver} closed by the other person`,
    });
  }

  // The single most important fact in the product, stated at its most basic:
  // one person very often marks a thing done that the other actually did.
  if (totals.handedOver > 0) {
    facts.push({
      id: "handovers",
      tier: "measure",
      label: "Noticed by one, closed by the other",
      value: totals.handedOver,
      detail: "Marked done by someone other than the person who wrote it down",
    });
  }

  for (const [name, slice] of [
    ["recent", recent],
    ["prior", prior],
  ]) {
    const pooled = pooledShare(slice);
    if (pooled.captured <= 0) continue;
    facts.push({
      id: `noticed-${name}`,
      tier: "measure",
      label: name === "recent" ? "Noticing, last few weeks" : "Noticing, before that",
      value: pooled.captured,
      detail:
        pooled.share >= 0.7 && !pooled.alsoCaught
          ? `${pooled.top.name} brought up ${sharePhrase(pooled.share)}`
          : // Naming one person at a near-tie would be pinning a name onto a
            // split, which reads as a finding when there is not one.
            "Notice was fairly even between you",
    });
  }

  return facts;
}

/**
 * Who noticed most across a whole slice, and what share they got.
 *
 * Pooled over the slice rather than averaged across weeks, and that choice is
 * load-bearing. A week holding a single capture scores a perfect 1.0 for whoever
 * wrote it, so averaging weekly shares lets the quietest week in the window
 * swing the result as hard as the busiest — a household that noticed evenly all
 * month would be reported as concentrated purely by arithmetic. Pooling counts
 * is also the more literal reading of "what share of these captures went to one
 * person".
 */
function pooledShare(slice) {
  const captured = slice.reduce((sum, week) => sum + week.captured, 0);
  if (captured === 0) return { share: 0, top: null, captured: 0, alsoCaught: false };

  const tally = new Map();
  for (const week of slice) {
    for (const person of week.people) {
      // Keyed on userId, not on the display name: two same-named partners are
      // two people, and `noticedIdentity` already proved that by giving them
      // separate rows. The name is only ever the label.
      const entry = tally.get(person.userId) ?? { name: person.name, count: 0 };
      entry.count += person.count;
      tally.set(person.userId, entry);
    }
  }
  const ranked = [...tally.entries()].sort(
    (a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name),
  );
  const top = ranked[0]?.[1];
  if (!top) return { share: 0, top: null, captured, alsoCaught: false };

  const runnerUp = ranked[1]?.[1];

  return {
    share: top.count / captured,
    top,
    captured,
    // True when somebody else also noticed plenty. Naming a name at a near-tie
    // reads as a finding when there is not one, so the caller needs to know.
    alsoCaught: Boolean(runnerUp) && runnerUp.count / captured >= 0.3,
  };
}

/**
 * A share, as words rather than a percentage.
 *
 * "Most of them" is checkable against memory. "71%" is a number nobody in the
 * household has ever seen, and it invites exactly the scoring reading this
 * product refuses. Bands are wide on purpose so the phrasing never claims more
 * precision than the count can honestly carry.
 */
export function sharePhrase(share) {
  if (!Number.isFinite(share) || share <= 0) return "none of them";
  if (share >= 0.9) return "nearly all of them";
  if (share >= 0.7) return "most of them";
  if (share >= 0.5) return "around half of them";
  if (share >= 0.3) return "some of them";
  return "a few of them";
}

/**
 * Tier 2. Comparisons, each carrying the method that produced it.
 *
 * `method` is not documentation — it is returned so the surface can print it,
 * and so a test can assert that a comparison without a stated method cannot be
 * built. Every observation below states which weeks and which measure.
 */
function buildObservations(recent, prior) {
  const observations = [];
  const recentPooled = pooledShare(recent);
  const priorPooled = pooledShare(prior);
  // A "concentration" claim needs the top name to actually be ahead. If both
  // partners noticed plenty, a difference between two large shares is a
  // difference within an even division, not a trend.
  const concentratedNow = recentPooled.share - priorPooled.share;
  const delta = !recentPooled.alsoCaught ? concentratedNow : Math.min(concentratedNow, 0);

  if (Math.abs(delta) >= BALANCE_MOVE_DELTA) {
    const moreConcentrated = delta > 0;
    observations.push({
      id: moreConcentrated ? "noticing-concentrating" : "noticing-spreading",
      tier: "observe",
      label: moreConcentrated ? "Noticing is more one-sided" : "Noticing is more even",
      // The method is part of the claim. Without it this sentence is a vibe.
      method: `Share of the captures in the last ${recent.length} weeks that went to whoever noticed most, compared with the ${prior.length} weeks before them.`,
      // Both the direction and the magnitude, as words. The number stays in the
      // object for a test to check; it is never rendered.
      moved: { direction: moreConcentrated ? "toward" : "away", from: priorPooled.share, to: recentPooled.share },
      sharePhrase: sharePhrase(recentPooled.share),
    });
  }

  const recentHandoffs = recent.reduce((sum, week) => sum + week.handedOver, 0);
  const priorHandoffs = prior.reduce((sum, week) => sum + week.handedOver, 0);
  if (recentHandoffs > 0 && recentHandoffs !== priorHandoffs) {
    observations.push({
      id: "handover-moved",
      tier: "observe",
      label: recentHandoffs > priorHandoffs ? "More things are crossing over" : "Fewer things are crossing over",
      method: `Captures marked done by the other person, counted per week across the last ${recent.length} weeks against the ${prior.length} before them.`,
      moved: { from: priorHandoffs, to: recentHandoffs, unit: "captures" },
    });
  }

  return observations;
}

/**
 * Tier 3. Possibilities, offered as questions.
 *
 * Reachable only from an observation that already passed its gates, and every
 * one is phrased so the household can simply say no. "This may reflect…" is not
 * a weaker claim, it is the only honest form available: the record cannot tell
 * anyone WHY noticing concentrates, only that it does.
 */
function buildOffers(observations, recent) {
  const offers = [];
  const concentrating = observations.find((o) => o.id === "noticing-concentrating");
  if (concentrating) {
    offers.push({
      id: "offer-keeping-track",
      tier: "offer",
      // Carries its own dependency explicitly, so a surface can render the
      // chain and a test can prove the offer never appears unsupported.
      because: concentrating.id,
      question:
        "When noticing lands with one of you more, it may be because more of it needs keeping track of. Does that match what is actually happening?",
    });
  }

  const spreading = observations.find((o) => o.id === "noticing-spreading");
  if (spreading) {
    offers.push({
      id: "offer-spreading",
      tier: "offer",
      because: spreading.id,
      question:
        "Noticing is landing more evenly than it was. If something changed to cause that, is it holding?",
    });
  }

  const crossing = observations.find((o) => o.id === "handover-moved");
  if (crossing && recent.length > 0) {
    offers.push({
      id: "offer-coordination",
      tier: "offer",
      because: crossing.id,
      question:
        "Things are moving from one of you noticing to the other closing them. Does that feel coordinated, or does it feel like one of you is chasing?",
    });
  }

  return offers;
}

/**
 * One sentence per tier, for surfaces that want a narrative rather than a
 * ledger. Returns null for any tier with nothing to say — the caller is never
 * handed a filler sentence to keep a section from looking empty.
 *
 * @param {ReturnType<typeof buildNoticeBalance>} balance
 * @param {{firstName?: string | null}} [options]
 * @returns {{measure: string|null, observe: string|null, offer: string|null}}
 */
export function describeNoticeBalance(balance, options = {}) {
  void options;

  const measure = balance.facts.find((fact) => fact.id === "handovers");
  const concentrating = balance.observations.find((o) => o.id === "noticing-concentrating");
  const spreading = balance.observations.find((o) => o.id === "noticing-spreading");
  const offer = balance.offers[0];

  return {
    measure: measure
      ? `Over these weeks, ${measure.value} thing${measure.value === 1 ? "" : "s"} ` +
        `${measure.value === 1 ? "was" : "were"} noticed by one of you and marked done by the other.`
      : null,
    observe: concentrating
      ? `Compared with the weeks before, noticing has been more one-sided — ${concentrating.sharePhrase} went to one person across the last few weeks.`
      : spreading
        ? `Compared with the weeks before, noticing has been landing more evenly between you.`
        : null,
    offer: offer ? offer.question : null,
  };
}