/**
 * Where a household's unclosed work actually stands.
 *
 * The board can tell you what entered it and what was marked done. It could
 * not tell you the thing that matters most for invisible labour: **what is
 * still open, how long has it been open, and who has said they are on it.**
 *
 * That gap is not cosmetic. The existing weekly count, `stillOpen`, only ever
 * counted captures made *this week* (`summarizeWeek` in weekly.mjs). So a
 * thing captured five weeks ago that nobody has dealt with was invisible to
 * the very panel meant to describe the week. A household could carry a
 * growing pile of loose ends and be told "2 still are open" every week. This
 * module fixes that by counting the whole open pile, honestly, and splitting
 * it along the one axis that makes redistribution possible.
 *
 * Four claims this module is built to keep:
 *
 *   1. Age is a fact, not a verdict. How long something has been open is
 *      measurable. It is never phrased as negligence.
 *   2. Unheld is not blame. An open item nobody has taken on is a shared
 *      observation about a shared record — the opposite of "you left this".
 *   3. No person is compared. Carries are reported in absolute numbers
 *      ("3 of 8 open things have someone on them"), never as a share that
 *      ranks the two partners. The number the reader needs is the uncovered
 *      one; the split between people is already on the board, row by row,
 *      where a person put it themselves.
 *   4. Silence beats a weak claim. An empty board returns an empty summary,
 *      not "everything is fine".
 *
 * Free of I/O and React so `node --test` can exercise it with a fixed clock.
 */

import { splitOpenByCarry } from "./carrying.mjs";
import { weekKeyOf } from "./rhythm.mjs";

/** Open for at least this long and it is reported as "been open a while". */
export const STALE_OPEN_WEEKS = 2;

/**
 * How many unheld items a summary will name.
 *
 * Capped deliberately. A list of everything undone is the shape of a guilt
 * screen, and naming only a couple keeps the panel a prompt rather than an
 * invoice.
 */
export const UNHELD_PREVIEW_LIMIT = 3;

const DAY_MS = 86_400_000;

/** Whole days since a capture was made, never negative and never NaN. */
export function daysOpen(item, now = new Date()) {
  const created = new Date(item?.created_at ?? "");
  if (Number.isNaN(created.getTime())) return null;
  const elapsed = now.getTime() - created.getTime();
  if (elapsed < 0) return null;
  return Math.floor(elapsed / DAY_MS);
}

/** Whole weeks since a capture was made. The unit the rhythm engine uses. */
export function weeksOpen(item, now = new Date()) {
  const days = daysOpen(item, now);
  return days === null ? null : Math.floor(days / 7);
}

/**
 * The honest age phrase for one open item.
 *
 * "3 weeks old" would sound like a reprimand; the product's voice throughout
 * is observational, so the same fact is expressed as duration and nothing
 * more. A sub-week item has no honest week count, so it says "this week"
 * rather than inventing "0 weeks".
 *
 * @returns {string | null}
 */
export function openAgePhrase(item, now = new Date()) {
  const weeks = weeksOpen(item, now);
  if (weeks === null) return null;
  if (weeks === 0) return "since this week";
  return weeks === 1 ? "for a week" : `for ${weeks} weeks`;
}

/**
 * Everything currently open, with the facts about it that a household needs.
 *
 * Only confirmed rows count: a capture still waiting to sync is not yet part
 * of the shared record, and letting a pending local row into this count would
 * tell the household they have agreed to more than they have.
 *
 * Ordering is oldest-first, because an open thing's age is the most useful
 * thing about it and newest-first is what hides that.
 *
 * @param {Array<object>} items
 * @param {Date} [now]
 */
export function openLooseEnds(items, now = new Date()) {
  const weekKey = weekKeyOf(now);
  const rows = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.pending || item.resolved) continue;
    if (daysOpen(item, now) === null) continue;
    const weeks = weeksOpen(item, now);
    rows.push({
      id: item.id,
      text: item.text,
      createdAt: item.created_at,
      weeksOpen: weeks,
      agePhrase: openAgePhrase(item, now),
      stale: weeks !== null && weeks >= STALE_OPEN_WEEKS,
      capturedThisWeek: weekKeyOf(item.created_at) === weekKey,
      carriedByUserId:
        typeof item.carried_by_user_id === "string" && item.carried_by_user_id
          ? item.carried_by_user_id
          : null,
    });
  }
  return rows.sort(
    (a, b) =>
      (b.weeksOpen ?? 0) - (a.weeksOpen ?? 0) ||
      String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")),
  );
}

/**
 * The household's unresolved load, as one honest picture.
 *
 * Counts the WHOLE open pile, not just this week's captures, which is the
 * whole point of this module: the previous `stillOpen` understated a growing
 * backlog by ignoring everything older than seven days.
 *
 * `unheldCount` is the load-bearing number — it is what makes redistribution
 * concrete, because an unheld thing is the only kind that can move. It is
 * deliberately reported as a count of THINGS and never as "yours" vs "mine",
 * so it reads as shared state rather than as a division of blame.
 *
 * @param {Array<object>} items
 * @param {Date} [now]
 */
export function unresolvedLoad(items, now = new Date()) {
  const open = openLooseEnds(items, now);
  const carried = splitOpenByCarry(items);
  const stale = open.filter((row) => row.stale);
  const unheld = open.filter((row) => !row.carriedByUserId);

  return {
    openCount: open.length,
    carriedCount: carried.carried,
    unheldCount: unheld.length,
    staleCount: stale.length,
    thisWeekCount: open.filter((row) => row.capturedThisWeek).length,
    oldestWeeks: open.length > 0 ? open[0].weeksOpen ?? 0 : 0,
    unheldPreview: unheld.slice(0, UNHELD_PREVIEW_LIMIT).map((row) => ({
      id: row.id,
      text: row.text,
      agePhrase: row.agePhrase,
      stale: row.stale,
    })),
    // True when there is enough here to say anything at all. Below this the
    // UI shows its quiet empty state rather than a reassuring sentence about
    // a household that has simply not used the board yet.
    hasAnything: open.length > 0,
  };
}

/**
 * One plain sentence for the household's unresolved load, or null.
 *
 * Says the load and what is uncovered. Never says who is behind, because
 * "you have more than me" is the comparison this product does not make —
 * and because the item rows already show every carry that was declared, so
 * the pair can see the split without the app ranking it for them.
 *
 * @returns {string | null}
 */
export function describeUnresolvedLoad(load) {
  if (!load?.hasAnything) return null;
  const open = load.openCount;
  const openNoun = open === 1 ? "thing" : "things";
  const carriedNoun = load.carriedCount === 1 ? "thing" : "things";

  if (load.unheldCount === 0) {
    const all =
      load.staleCount > 0
        ? ` All of them have someone on them, ${load.staleCount} of them for a while now.`
        : " All of them have someone on them right now.";
    return `${open} ${openNoun} ${open === 1 ? "is" : "are"} still open.${all}`;
  }

  const uncovered =
    load.carriedCount === 0
      ? `None of them has anyone on it yet`
      : `${load.unheldCount} of them ${load.unheldCount === 1 ? "has" : "have"} nobody on ${load.unheldCount === 1 ? "it" : "them"} yet, while ${load.carriedCount} ${carriedNoun} ${load.carriedCount === 1 ? "does" : "do"}`;

  const stale =
    load.staleCount > 0
      ? ` ${load.staleCount} ${load.staleCount === 1 ? "has" : "have"} been open a while now.`
      : "";

  return `${open} ${openNoun} ${open === 1 ? "is" : "are"} still open. ${uncovered}.${stale}`;
}

/**
 * One prompt for deciding whether to take something on.
 *
 * Redistribution needs a doorway, and the doorway is not "here are your
 * tasks". It is one open thing nobody has claimed, named plainly, with a
 * question rather than an instruction. Returns null whenever there is
 * nothing genuinely unheld, so the product never nudges over a settled board.
 *
 * @returns {{ id: string, text: string, agePhrase: string | null, sentence: string } | null}
 */
export function buildRedistributionPrompt(items, now = new Date()) {
  const open = openLooseEnds(items, now);
  if (open.length === 0) return null;

  const unheld = open.filter((row) => !row.carriedByUserId);
  // Nobody to redistribute TO is the case this must stay silent on: the
  // whole point is a fair swap, and prompting a solo household would be
  // asking it to hand work to nobody.
  const distinctCarriers = new Set(
    open.map((row) => row.carriedByUserId).filter(Boolean),
  );
  const householdHasTwoPeople = distinctCarriers.size >= 1;
  if (unheld.length === 0 || !householdHasTwoPeople) return null;

  // Oldest first: the thing that has waited longest is the one worth a look.
  const candidate = unheld[0];
  const age = candidate.agePhrase ? ` It has been open ${candidate.agePhrase}.` : "";
  return {
    id: `redistribute:${candidate.id}`,
    text: candidate.text,
    agePhrase: candidate.agePhrase,
    sentence: `“${candidate.text}” is open and nobody has said they are on it.${age} Is this one worth taking between you?`,
  };
}