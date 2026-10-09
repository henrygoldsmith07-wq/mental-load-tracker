/**
 * Who is carrying a thing right now.
 *
 * Noticed is not a task manager and must never become one, so this file is
 * deliberately narrow. It holds exactly one new fact about a capture:
 *
 *   "I am carrying this right now."   — stated by the person carrying it
 *
 * Everything it is NOT, and why each exclusion is load-bearing:
 *
 *   Not an assignment.  Nothing in the codebase writes `carried_by_user_id`
 *   on somebody else's behalf. A member can take something on; no member can
 *   put something on anyone else. That single absence is what keeps a rota,
 *   a chore chart, and a chivvying tool from growing out of this column.
 *
 *   Not a forecast or a complaint. It is the opposite of "you should be
 *   doing this" — it is one person saying, out loud, "this is on me". The
 *   partner is never notified and never told what to pick up.
 *
 *   Not the retrospective answer. `resolution_scope` answers "who did it",
 *   after the fact, and may be wrong. This answers "who is holding it",
 * *now*, and is cleared the moment the thing is marked done — because a closed
 *   item has no present tense. Keeping them separate is the whole reason both
 *   can be trusted.
 *
 *   Not a score input. Nothing counts carries and compares people. The two
 *   sides of a household are allowed to notice that one of them is holding
 *   more, but the product never ranks them on it. The review states what is
 *   unheld; it does not state who is behind.
 *
 * Free of I/O and React so the gating below is directly testable, matching
 * `attribution.mjs`.
 */

/**
 * True when the value is the single accepted answer. Kept as a one-value
 * vocabulary on purpose: an open-ended "carrier" picker is how this becomes
 * an assignment list, because an assignment needs a chooser.
 */
export function isCarriedBy(value) {
  return value === true;
}

/**
 * What the item row says about carrying, in the viewer's own language.
 *
 * `carryingSelf` is the only true carry the viewer may ever assert. A
 * household partner's carry is shown, but never set by this viewer — which is
 * enforced at the server, not here, and asserted in the security suite.
 *
 * A standing RESPONSIBILITY carry is a third thing, and is worded as such. The
 * item row itself has nobody on it while the recurring job has somebody; saying
 * "You are carrying this" would wrongly imply somebody claimed this particular
 * capture, so it says what is actually true — that you have got the standing
 * thing this row is an instance of.
 *
 * @param {object} item
 * @param {{userId?: string | null, partnerName?: string | null, displayName?: string | null}} [viewer]
 * @returns {{carrying: boolean, self: boolean, standing: boolean, label: string | null}}
 */
export function describeCarry(item, viewer = {}) {
  const carriedBy = typeof item?.carried_by_user_id === "string" && item.carried_by_user_id
    ? item.carried_by_user_id
    : null;
  // Read-only annotation added by `withResponsibilityCarries`. Absent means this
  // row is not covered by any standing agreement, which is the normal case.
  const standingBy =
    typeof item?.responsibility_carried_by === "string" && item.responsibility_carried_by
      ? item.responsibility_carried_by
      : null;

  if (!carriedBy && !standingBy) {
    return { carrying: false, self: false, standing: false, label: null };
  }

  const holder = carriedBy ?? standingBy;
  const isStanding = !carriedBy && Boolean(standingBy);
  const self = Boolean(viewer?.userId) && holder === viewer.userId;
  const who = self ? "You" : String(viewer?.partnerName ?? "Your partner");

  return {
    carrying: true,
    self,
    standing: isStanding,
    // Naming the partner is a fact the partner themselves recorded; it is not
    // the product inferring who is carrying what from who typed or closed it.
    label: isStanding
      ? self
        ? "You have got this one — it is part of something you have got"
        : `${who} has this one as part of something they have got`
      : self
        ? "You are carrying this"
        : `${who} is carrying this`,
  };
}

/**
 * The one question this vocabulary answers for a group of items: which are
 * open, and which of those is nobody's yet?
 *
 * Unheld is the interesting set. It is where redistribution actually becomes
 * possible — an item somebody has already taken on is not the problem to
 * solve, and an item nobody has taken on is a shared observation rather than
 * an accusation. The split is therefore a fact about the record, never a
 * verdict about a person.
 *
 * @param {Array<object>} items
 * @returns {{open: number, carried: number, unheld: Array<object>}}
 */
export function splitOpenByCarry(items) {
  const open = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.pending || item.resolved) continue;
    open.push(item);
  }
  return {
    open: open.length,
    carried: open.filter((item) => item.carried_by_user_id).length,
    unheld: open.filter((item) => !item.carried_by_user_id),
  };
}