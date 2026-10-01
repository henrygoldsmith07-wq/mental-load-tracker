/**
 * Who actually did the work — and, just as importantly, when we do not know.
 *
 * Noticed stores two different facts about finishing something:
 *
 *   who MARKED it done   a stored fact (resolved_by / resolved_by_user_id)
 *   who DID it           only known if the household said so
 *
 * Those are genuinely different. One person frequently marks a thing done that
 * the other actually did; a chore can genuinely be done by both. Collapsing
 * the two is how a household tool quietly becomes a blame engine, so the
 * product never treats "marked done" as "handled".
 *
 * The attribution mechanism is deliberately tiny: one optional field, set at
 * the moment an item is marked done, in the household's own words —
 *
 *   me · partner · together · not sure
 *
 * It is not an assignment. It has no due date, creates no task, alerts nobody,
 * and can stay empty forever: without it the product behaves exactly as it
 * does today. What it buys is the only thing that can honestly license a claim
 * about who is carrying what — a statement the household itself made.
 *
 * Kept free of I/O and of React so the gates below are directly testable.
 */

/** The four answers, in the order they are offered. */
export const RESOLUTION_SCOPES = ["me", "partner", "together", "unsure"];

export const SCOPE_LABELS = {
  me: "Me",
  partner: "Partner",
  together: "Together",
  unsure: "Not sure",
};

/** Second-person phrasing for a recorded scope, for the item row. */
export const SCOPE_PHRASES = {
  me: "me",
  partner: "your partner",
  together: "both of you",
  unsure: "not recorded",
};

/**
 * A per-person claim about who is CARRYING work needs real attribution
 * evidence behind it. Below this the product stays at household level, or
 * talks about capturing — which is a fact it actually holds.
 */
export const ATTRIBUTION_MIN_CLAIMS = 3;

/** Below this many attributed captures a person is never singled out. */
export const ATTRIBUTION_MIN_PER_PERSON = ATTRIBUTION_MIN_CLAIMS;

/**
 * @param {unknown} value
 * @returns {value is typeof RESOLUTION_SCOPES[number]}
 */
export function isResolutionScope(value) {
  return typeof value === "string" && RESOLUTION_SCOPES.includes(value);
}

/**
 * Resolve who actually did an item, given who marked it done.
 *
 * "me" and "partner" are relative to whoever marked the item done, which is
 * what a household actually answers in the moment — it needs no knowledge of
 * the partner's account id. "together" and "not sure" have no single doer, and
 * saying so is the honest answer rather than a missing one.
 *
 * @param {object} item
 * @param {{markerUserId?: string | null, partnerUserId?: string | null,
 *          markerName?: string | null, partnerName?: string | null}} people
 * @returns {{scope: string | null, doerUserId: string | null, doerName: string | null,
 *            single: boolean, source: "attributed" | "shared" | "unknown" | "marker-only"}}
 */
export function resolveDoer(item, people) {
  const scope = isResolutionScope(item?.resolution_scope) ? item.resolution_scope : null;
  const markerUserId = people?.markerUserId ?? null;
  const partnerUserId = people?.partnerUserId ?? null;
  const markerName = people?.markerName ?? null;
  const partnerName = people?.partnerName ?? null;

  if (scope === "me") {
    return { scope, doerUserId: markerUserId, doerName: markerName, single: true, source: "attributed" };
  }
  if (scope === "partner") {
    return { scope, doerUserId: partnerUserId, doerName: partnerName, single: true, source: "attributed" };
  }
  if (scope === "together" || scope === "unsure") {
    return { scope, doerUserId: null, doerName: null, single: false, source: "shared" };
  }

  // No attribution recorded. The marker is a known fact but NOT a doer, so the
  // answer is explicitly "we do not know who did it".
  return {
    scope: null,
    doerUserId: null,
    doerName: null,
    single: false,
    source: item?.resolved ? "marker-only" : "unknown",
  };
}

/**
 * Build a per-household doer resolver.
 *
 * The two members are looked up from the membership list so same-name members
 * stay separate (stable user ids, never display names) and so the partner's
 * current display name is used.
 *
 * @param {Array<{user_id: string, display_name: string}>} members
 * @returns {(item: object) => ReturnType<typeof resolveDoer>}
 */
export function createDoerResolver(members) {
  const ids = (Array.isArray(members) ? members : [])
    .filter((member) => member && typeof member.user_id === "string")
    .map((member) => [member.user_id, String(member.display_name ?? "")]);
  const byId = new Map(ids);
  return (item) => {
    const markerUserId =
      typeof item?.resolved_by_user_id === "string" && item.resolved_by_user_id
        ? item.resolved_by_user_id
        : null;
    const partnerUserId = markerUserId
      ? ids.find(([id]) => id !== markerUserId)?.[0] ?? null
      : null;
    return resolveDoer(item, {
      markerUserId,
      partnerUserId,
      markerName: markerUserId ? byId.get(markerUserId) ?? null : null,
      partnerName: partnerUserId ? byId.get(partnerUserId) ?? null : null,
    });
  };
}

/**
 * How much real attribution evidence a household has accumulated.
 *
 * `canComparePeople` is the gate every person-level claim about doing the work
 * must pass. It is deliberately hard to reach: at least
 * ATTRIBUTION_MIN_CLAIMS items attributed to each of two different people. A
 * household that never uses the field simply never gets those claims, and
 * nothing else about the product changes.
 *
 * @param {Array<object>} items
 * @param {(item: object) => {doerUserId: string | null, doerName: string | null,
 *   single: boolean, scope: string | null}} resolveDoerFn
 */
export function attributionEvidence(items, resolveDoerFn) {
  const byPerson = new Map();
  let attributedCount = 0;
  let sharedCount = 0;
  let unsureCount = 0;
  let markedDoneCount = 0;

  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.resolved) continue;
    markedDoneCount += 1;
    const doer = resolveDoerFn(item);
    if (doer.scope === "together") sharedCount += 1;
    else if (doer.scope === "unsure") unsureCount += 1;
    if (!doer.single || !doer.doerUserId) continue;
    attributedCount += 1;
    const key = `user:${doer.doerUserId}`;
    const entry = byPerson.get(key) ?? {
      userId: doer.doerUserId,
      name: doer.doerName ?? "A household member",
      count: 0,
    };
    entry.count += 1;
    entry.name = doer.doerName ?? entry.name;
    byPerson.set(key, entry);
  }

  const people = [...byPerson.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name),
  );
  for (const person of people) person.enough = person.count >= ATTRIBUTION_MIN_PER_PERSON;

  return {
    attributedCount,
    sharedCount,
    unsureCount,
    markedDoneCount,
    byPerson: people,
    canComparePeople: people.filter((person) => person.enough).length >= 2,
  };
}

/**
 * One honest sentence about who is doing the work, or null when the household
 * has not said. Never infers a doer from who noticed or who marked something
 * done.
 *
 * @param {{byPerson: Array<{name: string, count: number, enough: boolean}>,
 *          canComparePeople: boolean, sharedCount?: number}} evidence
 * @returns {string | null}
 */
export function describeAttribution(evidence) {
  if (!evidence?.canComparePeople) return null;
  const [top, second] = evidence.byPerson.filter((person) => person.enough);
  if (!top) return null;
  const noun = top.count === 1 ? "item" : "items";
  if (second && top.count === second.count) {
    return `When you say who did it, it has been even: ${top.count} ${noun} each for ${top.name} and ${second.name}.`;
  }
  return `When you say who did it, ${top.name} is named on ${top.count} ${noun}.`;
}
