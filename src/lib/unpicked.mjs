/**
 * "Noticed but never picked up."
 *
 * The product's most honest limitation is that it knows who *noticed* a thing,
 * not who *did* it. The "I'm on it" carry is the bridge between the two, but it
 * is self-declared and optional, so its coverage will always be thin. Rather
 * than hide that gap, this surfaces it as an insight: work one person has been
 * carrying in their head — remembering it needs doing — without ever putting a
 * name against it is exactly the invisible load the whole product is about.
 *
 * Two guards keep this honest rather than nagging, and both mirror decisions
 * already made in `detectDrift`:
 *
 *   - It only speaks for a household of two or more. For a solo household
 *     "unpicked" is just a to-do list, and this app deliberately refuses to
 *     become one.
 *   - A freshly noticed item gets a grace period, because the person who
 *     noticed it may simply not have had a chance to pick it up yet — and this
 *     must never read as a scolding.
 *
 * A row covered by a standing responsibility carry is not unpicked either: the
 * household has already said somebody has the standing thing, and the feed and
 * the review both count the row as held. Matching goes through
 * `sameResponsibility`, the same matcher `openLooseEnds` uses, so the three
 * surfaces cannot disagree about one arrangement.
 *
 * Pure logic, no network or storage, so `node --test` can exercise it directly.
 */

import { sameResponsibility } from "./rhythm.mjs";

/** Grace period before an unpicked item is worth mentioning, in days. */
export const UNPICKED_MIN_AGE_DAYS = 3;
/** Fewer than this many unpicked items is noise, not a pattern. */
export const UNPICKED_MIN_COUNT = 1;

const DAY_MS = 86_400_000;

/**
 * @typedef {import("./types").Item} Item
 *
 * @typedef {Object} UnpickedNoticer
 * @property {string | null} userId
 * @property {string | null} name   display name from the roster, else as-captured
 * @property {number} count
 * @property {Item[]} items
 *
 * @typedef {Object} Unpicked
 * @property {number} total
 * @property {UnpickedNoticer[]} breakdown      sorted most-noticed first
 * @property {UnpickedNoticer | null} concentration  one person noticed > half, else null
 * @property {Item[]} items                   oldest first
 */

/**
 * @param {Item[]} items
 * @param {Array<{ user_id: string; display_name?: string }>} members
 * @param {Date} [now]
 * @param {Array<{ label: string; carried_by_user_id: string }>} [carries]
 *   Standing responsibilities somebody has said are on them. A row whose
 *   responsibility is claimed is held, not unpicked — the same resolution
 *   `openLooseEnds` applies. Defaulted to empty so existing callers keep
 *   working and the module has no opinion until a surface supplies carries.
 * @returns {Unpicked | null}
 */
export function buildUnpicked(items, members, now = new Date(), carries = []) {
  // A solo household has no imbalance to surface.
  if (!Array.isArray(members) || members.length < 2) return null;
  if (!Array.isArray(items)) return null;

  const cutoff = now.getTime() - UNPICKED_MIN_AGE_DAYS * DAY_MS;
  const claimed = (Array.isArray(carries) ? carries : []).filter(
    (carry) => carry && typeof carry.label === "string" && carry.carried_by_user_id,
  );

  const unpicked = items.filter((item) => {
    if (!item) return false;
    if (item.resolved) return false; // done is done
    // Withdrawn — the capturer said it "wasn't right". It must never count
    // anywhere, and `Board` filters these upstream; this is the module doing
    // its own contract rather than trusting every caller to.
    if (item.retracted_at) return false;
    // Still queued locally: not yet a fact about the household.
    if (item.pending) return false;
    if (item.carried_by_user_id) return false; // someone's already on it
    // A standing responsibility carry covers the rows underneath it. Without
    // this the panel said "nobody's picked up yet" about a row the feed and
    // the review both count as held. The annotation check covers callers that
    // pass `withResponsibilityCarries` output; the matcher check covers raw
    // rows plus carries, through the one shared matcher.
    if (item.responsibility_carried_by) return false;
    if (claimed.some((carry) => sameResponsibility(carry.label, String(item.text ?? "")))) return false;
    const created = new Date(item.created_at).getTime();
    if (!Number.isFinite(created)) return false;
    return created <= cutoff; // past the grace period
  });

  if (unpicked.length < UNPICKED_MIN_COUNT) return null;

  // Oldest first: the longest-waiting thing is the one worth seeing first.
  unpicked.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

  // Who has been carrying these in their head? Keyed by the stable user id; the
  // name is resolved from the current roster so the copy never leaks a raw id,
  // falling back to the name as it was captured, then to nothing.
  const nameFor = new Map(members.map((m) => [m.user_id, m.display_name ?? null]));
  const byNoticer = new Map();
  for (const item of unpicked) {
    const key = item.created_by ?? "__unknown__";
    let entry = byNoticer.get(key);
    if (!entry) {
      entry = {
        userId: item.created_by ?? null,
        name: nameFor.get(item.created_by) ?? item.noticed_by ?? null,
        count: 0,
        items: [],
      };
      byNoticer.set(key, entry);
    }
    entry.count += 1;
    entry.items.push(item);
  }

  const breakdown = [...byNoticer.values()].sort((a, b) => b.count - a.count);
  const top = breakdown[0];
  // Only claim concentration when one person genuinely noticed the majority —
  // otherwise the copy would invent a leader out of an even split.
  const concentration = top && top.count > unpicked.length / 2 ? top : null;

  return { total: unpicked.length, breakdown, concentration, items: unpicked };
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The one sentence the panel leads with. Returns null when there is nothing to
 * say, so the panel can simply not render.
 *
 * Kept here, beside the logic and tested with it, in the same spirit as
 * `describeDrift` — the phrasing *is* part of the behaviour, not decoration.
 *
 * @param {Unpicked | null} unpicked
 * @returns {string | null}
 */
export function describeUnpicked(unpicked) {
  if (!unpicked || unpicked.total === 0) return null;

  const things = plural(unpicked.total, "thing is", "things are");
  if (unpicked.concentration?.name) {
    // "1 was noticed by Sam" reads as a count of noticed things rather than a
    // pointer to them, so the second sentence refers back with a pronoun.
    const theirs = unpicked.concentration.count === 1 ? "It was" : "They were";
    return `${things.charAt(0).toUpperCase()}${things.slice(1)} sitting on the board that nobody’s picked up yet. ${theirs} noticed by ${unpicked.concentration.name}.`;
  }
  return `${things.charAt(0).toUpperCase()}${things.slice(1)} sitting on the board that nobody’s picked up yet.`;
}
