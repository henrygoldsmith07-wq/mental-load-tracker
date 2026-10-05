/**
 * Carrying a whole responsibility, and noticing when one quietly drifts.
 *
 * Carrying as it exists lives on a single item: "I have got this specific
 * thing". That is honest but narrow, because most of what a household carries
 * is not a task — it is a standing thing that comes back every week. Groceries,
 * school letters, the bins, the car. Those are *responsibilities*, and a
 * per-item flag cannot represent one: every new "buy milk" row arrives with
 * nobody on it, so a household that had genuinely agreed "groceries are mine"
 * looks like it had agreed nothing at all.
 *
 * This module adds that continuity, and the one observation worth drawing
 * from it. It does NOT add assignment.
 *
 * ── What this is not ────────────────────────────────────────────────────────
 *
 * There is no operation here that names anybody but the caller. There is no
 * "transfer", no "assign", no "this is now yours", and no way for one person
 * to put a responsibility on another. That is not an oversight to be fixed in
 * a later pass — it is the feature. A shared load is moved by the person
 * carrying it putting it down and the other person picking it up, which is the
 * only version of this that survives two people actually living together. The
 * moment one person can hand the other a responsibility, the app stops being
 * a way to notice a load and becomes a way to administer one, and it becomes
 * something you can use against someone.
 *
 * So the product's job is to make the load *legible*, and the household's job
 * is to move it. This module's job is to say what is true, in a form two
 * people can argue with calmly.
 *
 * ── Why drift is stated as an observation, not a verdict ───────────────────
 *
 * Drift here means: a responsibility whose noticing consistently lands on one
 * person. That is a measured fact about the record. What it *means* — that
 * someone is doing too much, that one person is under-appreciated, that the
 * household should change something — is an interpretation, and the product
 * does not get to make that call. Every sentence below is written so it can be
 * true and still leave the household to decide what to do about it.
 *
 * The example this is built for:
 *
 *   "Over the last four weeks, you noticed most of the changes to household
 *    supplies. It comes back every week, and nobody has said who has it."
 *
 * Every clause in that is checkable against the record. It contains no
 * accusation, no comparison of worth, and no instruction.
 *
 * Free of I/O and React so `node --test` can exercise it with a fixed clock.
 */

import { buildRhythms, noticedIdentity, sameResponsibility } from "./rhythm.mjs";

/**
 * How many sightings a responsibility needs before it is called a standing
 * thing rather than a one-off.
 *
 * Two is the rhythm engine's own bar for "this keeps coming back"; using the
 * same number means "responsibility" and "rhythm" can never disagree about how
 * many times something has to happen before it counts.
 */
export const RESPONSIBILITY_MIN_SIGHTINGS = 2;

/**
 * How recent the last sighting must be for a responsibility to still be live.
 *
 * A responsibility nobody has mentioned in months is history, not load. Naming
 * it would be inventing work to worry about.
 */
export const RESPONSIBILITY_MAX_DAYS_SINCE = 56;

/**
 * How many weeks of consistent one-sided noticing make a pattern worth naming.
 *
 * One week is noise. Two could be a bad week. Three is a habit. This is the
 * line between "here is something that happened" and "here is something we
 * noticed a few times", and it is deliberately conservative: a false pattern
 * here reads as an accusation, which is the one thing this product must never
 * do by accident.
 */
export const DRIFT_MIN_WEEKS = 3;

/** Above this share of sightings, noticing is treated as landing on one person. */
export const DRIFT_NOTICING_SHARE = 0.7;

/** Responsibilities reported in one observation list, so the UI stays calm. */
export const DRIFT_PREVIEW_LIMIT = 3;

const DAY_MS = 86_400_000;

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Attach a responsibility-level carry to every capture that belongs to it.
 *
 * Items carry their own `carried_by_user_id` — a specific thing held right now.
 * A responsibility carry is broader: it is about the standing thing. This
 * merges the two for display without ever writing one into the other, because
 * they answer different questions and "who has this today" is not the same
 * fact as "who has groceries".
 *
 * Matching goes through `sameResponsibility` — the engine's own matcher — so a
 * carry recorded against "Grocery shopping" is found again by the rhythm
 * labelled "Groceries". Comparing the strings directly would quietly split one
 * responsibility in two, and a household that had agreed something would see
 * it silently un-agreed.
 *
 * @param {Array<object>} items
 * @param {Array<{label: string, carried_by_user_id: string, carried_at?: string}>} carries
 * @returns {Array<object>} new array; inputs are not mutated
 */
export function withResponsibilityCarries(items, carries) {
  const list = Array.isArray(items) ? items : [];
  const held = (Array.isArray(carries) ? carries : []).filter(
    (carry) => carry && typeof carry.label === "string" && carry.carried_by_user_id,
  );
  if (held.length === 0) return list.map((item) => ({ ...item }));

  return list.map((item) => {
    const match = held.find((carry) => sameResponsibility(carry.label, String(item?.text ?? "")));
    if (!match) return { ...item };
    return {
      ...item,
      // Read-only view for the UI. `responsibility_carried_by` is never
      // persisted onto the item row: that would make a standing agreement look
      // like a fact about this one capture, which it is not.
      responsibility_carried_by: match.carried_by_user_id,
      responsibility_carried_at: match.carried_at ?? null,
    };
  });
}

/**
 * Every standing responsibility the household currently recognises.
 *
 * This is the unit Noticed actually cares about. "Buy milk" is an item;
 * "groceries" is a responsibility; the second is what recurs, what drifts, and
 * what two people argue about at the kitchen table.
 *
 * @param {Array<object>} items
 * @param {{now?: Date, minSightings?: number}} [options]
 * @returns {Array<{id: string, label: string, sightings: number, weeksSeen: number,
 *   lastSeenAt: string|null, items: Array<object>, noticedBy: Array<object>}>}
 */
export function buildResponsibilities(items, options = {}) {
  const now = options.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  const minSightings = Number.isFinite(options.minSightings)
    ? options.minSightings
    : RESPONSIBILITY_MIN_SIGHTINGS;

  const nowMs = now.getTime();
  return buildRhythms(items, {
    now,
    minCaptures: minSightings,
    // Look back far enough to find the group; the live filter below then
    // decides whether it is still a present-tense thing. Widening this window
    // without the filter would start reporting responsibilities nobody has
    // mentioned in months, which is inventing work rather than noticing it.
    windowDays: RESPONSIBILITY_MAX_DAYS_SINCE * 2,
  })
    .filter((rhythm) => {
      const lastSeen = validDate(rhythm.lastSeenAt);
      if (!lastSeen) return false;
      return nowMs - lastSeen.getTime() <= RESPONSIBILITY_MAX_DAYS_SINCE * DAY_MS;
    })
    // Renamed to this module's vocabulary rather than handing the raw engine
    // shape back. `occurrences` means "captures in the window"; `sightings`
    // means the same thing here, and saying so once is cheaper than every
    // caller remembering which name this module uses.
    .map((rhythm) => ({
      id: rhythm.id,
      label: rhythm.label,
      sightings: rhythm.occurrences,
      weeksSeen: rhythm.weeksSeen,
      lastSeenAt: rhythm.lastSeenAt,
      items: rhythm.items,
    }));
}

/**
 * The one observation this module exists to produce.
 *
 * A responsibility drifts when two things are both true over a consistent
 * stretch of weeks: one person is doing all or most of the NOTICING, and
 * nobody has said who has it. Either alone is unremarkable — one person
 * noticing everything while the other takes everything is a fair division of
 * labour that needs no comment, and someone holding a responsibility they
 * chose is not drifting at all. It is the combination, sustained, that means
 * nobody is actually holding the noticing, which is the thing a household
 * usually wants to change.
 *
 * The household must genuinely have two people. A person living alone is not
 * imbalanced, and naming it would be inventing a second person for them to
 * feel something toward. Membership is taken as an argument rather than
 * inferred, so this can never be reached by accident.
 *
 * What is deliberately NOT here:
 *
 *   * No comparison of how much each person does overall. This looks at one
 *     responsibility and who tends to bring it up. That is narrower than a
 *     fairness claim and much harder to misread as one.
 *   * No "you are carrying too much". The sentence never says whose problem it
 *     is, because the record cannot know that.
 *   * No advice. The output is an observation; what to do about it is the
 *     household's decision, made in their own words, not the app's.
 *
 * @param {Array<object>} items
 * @param {Array<object>} carries existing responsibility carries
 * @param {{now?: Date, members?: Array<unknown>, minWeeks?: number}} [options]
 * @returns {{observations: Array<object>, hasAnything: boolean}}
 */
export function detectDrift(items, carries, options = {}) {
  const now = options.now instanceof Date && !Number.isNaN(options.now.getTime()) ? options.now : new Date();
  const minWeeks = Number.isFinite(options.minWeeks) ? options.minWeeks : DRIFT_MIN_WEEKS;
  const list = Array.isArray(items) ? items : [];
  const held = Array.isArray(carries) ? carries : [];

  // A solo household has nobody to be lopsided towards. Saying "most of what
  // brought this up was you" to someone who lives alone is just noise with an
  // accusation attached.
  const members = Array.isArray(options.members) ? options.members : [];
  if (members.length < 2) return { observations: [], hasAnything: false };

  const observations = [];

  for (const rhythm of buildResponsibilities(list, { now })) {
    // Somebody has said they have this one. That is a decision the household
    // already made, and it is not drift however lopsided the noticing is.
    const isHeld = held.some((carry) => sameResponsibility(carry.label, rhythm.label));
    if (isHeld) continue;

    // Who noticed it, across every sighting. Identities come from the rhythm
    // engine so same-named partners stay two people.
    const byPerson = new Map();
    for (const item of rhythm.items) {
      if (item?.pending) continue;
      const identity = noticedIdentity(item);
      if (!identity?.userId) continue;
      const entry = byPerson.get(identity.key) ?? { ...identity, count: 0 };
      entry.count += 1;
      byPerson.set(identity.key, entry);
    }
    if (byPerson.size === 0) continue;

    const people = [...byPerson.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name),
    );
    const top = people[0];
    const share = top.count / rhythm.sightings;
    if (share < DRIFT_NOTICING_SHARE) continue;

    // "Weeks" here means weeks in which this responsibility came back at all,
    // not elapsed calendar weeks — a responsibility noticed twice in one week
    // has not demonstrated a pattern across weeks.
    if (rhythm.weeksSeen < minWeeks) continue;

    const lastSeen = validDate(rhythm.lastSeenAt);
    observations.push({
      id: rhythm.id,
      label: rhythm.label,
      sightings: rhythm.sightings,
      weeksSeen: rhythm.weeksSeen,
      lastSeenAt: lastSeen ? lastSeen.toISOString() : null,
      // The person whose noticing concentrated here. Stated because the
      // household cannot act on "someone" — and because "you noticed most of
      // this" is a fact, not a claim about effort.
      noticedMostlyBy: { key: top.key, userId: top.userId, name: top.name },
      noticedShare: share,
      // Also everyone who noticed it, so a UI can show the split honestly
      // rather than implying the other person was absent from the
      // responsibility.
      alsoNoticedBy: people.slice(1).map((person) => person.name),
      // Kept as a count as well as a share. A count is the thing a household
      // can check against its own memory; a percentage invites the reading
      // that this is a score, which it is not.
      noticedCount: top.count,
    });
  }

  observations.sort(
    (a, b) => b.weeksSeen - a.weeksSeen || b.noticedCount - a.noticedCount || a.label.localeCompare(b.label),
  );

  return { observations: observations.slice(0, DRIFT_PREVIEW_LIMIT), hasAnything: observations.length > 0 };
}

/**
 * One neutral sentence about a drifting responsibility.
 *
 * Every clause is a measured fact. No clause is an interpretation, and the
 * last one explicitly stops short of telling anybody what to do — that gap is
 * deliberate and is the line between a pattern and an accusation.
 *
 * @param {{label: string, noticedMostlyBy: {name: string}, sightings: number,
 *          weeksSeen: number}} observation
 * @returns {string}
 */
export function describeDrift(observation) {
  const { label, noticedMostlyBy, sightings, weeksSeen } = observation;
  const theirName = noticedMostlyBy?.name || "one of you";
  const unit = weeksSeen === 1 ? "week" : "weeks";
  const spotted = sightings === 1 ? "time" : "times";
  // The count and the week count are both stated as whole numbers a household
  // can check against its own memory. A share or a percentage here would turn
  // the sentence into a score, which is the thing this product refuses to be.
  const seen = Number.isFinite(sightings) ? sightings : rhythmCountFallback(observation);
  return (
    `${label} has come back ${seen} ${spotted} over ${weeksSeen} ${unit}, and most of what` +
    ` brought it up was ${theirName}. Nobody has said who has it.`
  );
}

/**
 * Older callers of `describeDrift` may only carry the week count. Falls back to
 * it rather than printing "has come back times", which is what a missing count
 * produces if it is allowed to render.
 */
function rhythmCountFallback(observation) {
  return Number.isFinite(observation?.weeksSeen) ? observation.weeksSeen : 1;
}
