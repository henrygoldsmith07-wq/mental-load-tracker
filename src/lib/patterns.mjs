/**
 * Month-scale pattern detection for Noticed's weekly review.
 *
 * The product moment is when two people see what repeatedly had to be
 * remembered, anticipated and followed up — and who was noticing it. This
 * module derives those patterns entirely on-device from the household's own
 * history: theme × person concentration, how evenly noticing was shared
 * compared with last month, who ends up closing each theme's items, and
 * recurring responsibilities that keep coming back without sticking.
 *
 * Everything surfaced here is a plain observation. Nothing becomes a score,
 * a leaderboard, or an assignment; the only action offered is words — a
 * conversation starter the pair can use to talk, or to redistribute a
 * responsibility between themselves.
 *
 * Kept free of I/O so `node --test` can exercise it with a fixed clock.
 */

import { inferCategory } from "./categories.mjs";
import { normalizeNoticedText } from "./weekly.mjs";
import { AWARENESS_QUESTION_VERSION } from "./study.mjs";
import {
  attributionEvidence,
  createDoerResolver,
  describeAttribution,
} from "./attribution.mjs";
import {
  balanceFromShares,
  buildRhythms,
  CLOCK_SKEW_TOLERANCE_MS,
  sameResponsibility,
} from "./rhythm.mjs";

/**
 * Re-exported, not redefined. This number was previously a byte-for-byte copy
 * of the rhythm engine's, which meant two copies could drift and the monthly
 * panel could disagree with the digest about how evenly noticing was split.
 * There is now one definition and both surfaces read it.
 */
export { balanceFromShares };

/** Below this many notices a concentration claim is noise, not a pattern. */
export const CONCENTRATION_MIN_NOTICES = 3;
/** "Almost always by the same person." */
export const CONCENTRATION_MIN_SHARE = 0.7;
/** Last month needs enough signal before a trend means anything. */
export const TREND_MIN_PREV_COUNT = 2;
/** Balance must move at least this much month-over-month to be called. */
export const BALANCE_TREND_DELTA = 0.15;
/** Noticing-and-closing alone needs real volume before it is claimed. */
export const SOLO_CARRY_MIN_NOTICES = 4;
export const SOLO_CARRY_MIN_RESOLUTIONS = 2;

const WEEK_MS = 7 * 86_400_000;

function monthStart(date, offsetMonths = 0) {
  return new Date(date.getFullYear(), date.getMonth() - offsetMonths, 1);
}

function identityKey(userId, name) {
  return userId ? `user:${userId}` : `legacy:${name}`;
}

function itemIdentity(item) {
  const name = String(item?.noticed_by ?? "Someone");
  const userId =
    typeof item?.created_by === "string" && item.created_by
      ? item.created_by
      : null;
  return {
    key: identityKey(userId, name),
    userId,
    name,
    color: item?.noticed_by_color ?? null,
  };
}

function resolverIdentity(item) {
  const noticed = itemIdentity(item);
  const name = String(item?.resolved_by ?? noticed.name);
  const explicitUserId =
    typeof item?.resolved_by_user_id === "string" && item.resolved_by_user_id
      ? item.resolved_by_user_id
      : null;

  // Older/imported rows may have resolver names but no resolver user id.
  // When the resolver name still matches the noticer, keep the known creator
  // identity instead of inventing a false hand-off.
  const userId =
    explicitUserId ??
    (name === noticed.name ? noticed.userId : null);

  return {
    key: identityKey(userId, name),
    userId,
    name,
  };
}

function sameIdentity(person, reviewerName, reviewerUserId) {
  if (person?.userId && reviewerUserId) {
    return person.userId === reviewerUserId;
  }
  return Boolean(reviewerName && person?.name === reviewerName);
}

function aggregateThemes(items, startMs, endMs) {
  const themes = new Map();

  function ensureTheme(category) {
    let entry = themes.get(category.id);
    if (!entry) {
      entry = {
        ...category,
        count: 0,
        resolutions: 0,
        handoffs: 0,
        byPerson: new Map(),
        byResolver: new Map(),
      };
      themes.set(category.id, entry);
    }
    return entry;
  }

  // Pass one: what was noticed this month, and by whom.
  for (const item of items) {
    const createdAt = new Date(item.created_at ?? 0).getTime();
    if (!(createdAt >= startMs && createdAt < endMs)) continue;
    const category = inferCategory(item.text);
    if (!category) continue;

    const entry = ensureTheme(category);
    entry.count += 1;
    const person = itemIdentity(item);
    const personEntry = entry.byPerson.get(person.key) ?? {
      ...person,
      count: 0,
    };
    personEntry.count += 1;
    // Prefer the newest visible identity for the same stable user id.
    personEntry.name = person.name;
    personEntry.color = person.color ?? personEntry.color;
    entry.byPerson.set(person.key, personEntry);
  }

  // Pass two: who ended up closing each theme's items this month. Stable ids
  // keep same-name household members separate and make hand-offs accurate.
  for (const item of items) {
    if (!item.resolved || !item.resolved_at) continue;
    const resolvedAt = new Date(item.resolved_at).getTime();
    if (!(resolvedAt >= startMs && resolvedAt < endMs)) continue;
    const category = inferCategory(item.text);
    if (!category) continue;

    const entry = ensureTheme(category);
    entry.resolutions += 1;
    const noticed = itemIdentity(item);
    const resolver = resolverIdentity(item);
    if (resolver.key !== noticed.key) entry.handoffs += 1;
    const resolverEntry = entry.byResolver.get(resolver.key) ?? {
      ...resolver,
      count: 0,
    };
    resolverEntry.count += 1;
    resolverEntry.name = resolver.name;
    entry.byResolver.set(resolver.key, resolverEntry);
  }

  return Array.from(themes.values())
    .map((theme) => {
      const people = Array.from(theme.byPerson.values())
        .sort(
          (a, b) =>
            b.count - a.count ||
            a.name.localeCompare(b.name) ||
            a.key.localeCompare(b.key),
        );
      const total = people.reduce((sum, p) => sum + p.count, 0) || 1;
      const topShare = people[0] ? people[0].count / total : 0;

      const resolvers = Array.from(theme.byResolver.values()).sort(
        (a, b) =>
          b.count - a.count ||
          a.name.localeCompare(b.name) ||
          a.key.localeCompare(b.key),
      );
      const resolutionTotal =
        resolvers.reduce((sum, resolver) => sum + resolver.count, 0) || 1;

      return {
        id: theme.id,
        label: theme.label,
        count: theme.count,
        people,
        topKey: people[0]?.key ?? null,
        topUserId: people[0]?.userId ?? null,
        topName: people[0]?.name ?? null,
        topShare,
        balance: balanceFromShares(topShare, people.length),
        resolutions: theme.resolutions,
        handoffs: theme.handoffs,
        resolveTopKey: resolvers[0]?.key ?? null,
        resolveTopUserId: resolvers[0]?.userId ?? null,
        resolveTopName: resolvers[0]?.name ?? null,
        resolveTopShare: resolvers.length
          ? resolvers[0].count / resolutionTotal
          : 0,
      };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Responsibilities whose normalized wording keeps coming back — re-noticed
 * within the period after being marked done, or still sitting open after
 * multiple notices. Both are the signature of a responsibility with no clear
 * shared expectation yet.
 */
export function findRecurringOpen(items, endMs, now = new Date(), carries = []) {
  // Grouping comes from the shared rhythm engine, so a responsibility this
  // panel calls recurring is the same one the forecast projects. An exact
  // normalized-wording match would disagree with the engine on near-identical
  // phrasings, which is exactly the contradiction the engine exists to remove.
  //
  // A responsibility somebody has already said is on them is settled, so it is
  // not "still unresolved" and must not be called a loose end here. Matched
  // through `sameResponsibility`, the one matcher the load panel, the drift
  // engine and the conversation prompt use.
  const claimed = (Array.isArray(carries) ? carries : []).filter(
    (carry) => carry && typeof carry.label === "string" && carry.carried_by_user_id,
  );
  const recurring = [];
  for (const rhythm of buildRhythms(items, { now, minCaptures: 2 })) {
    if (claimed.some((carry) => sameResponsibility(carry.label, rhythm.label))) continue;
    const ordered = [...rhythm.items].sort(
      (a, b) =>
        new Date(a.created_at ?? 0).getTime() -
        new Date(b.created_at ?? 0).getTime(),
    );
    const latest = ordered[ordered.length - 1];
    if (new Date(latest.created_at ?? 0).getTime() >= endMs) continue;

    // The engine already decided what "bounced" means, with the same
    // resolved-then-re-noticed rule, so this panel cannot use a different one.
    const bounced = rhythm.reopenedAfterDone > 0;
    const stillOpen = !latest.resolved;
    if (!(stillOpen || bounced)) continue;

    recurring.push({
      text: rhythm.label,
      occurrences: rhythm.occurrences,
      bounced,
      lastSeen: latest.created_at,
      firstSeen: rhythm.firstSeenAt,
      weeksBack: rhythm.weeksBack,
      noticedBy: rhythm.noticedBy.map((person) => [
        person.name,
        person.count,
        person.userId,
        person.key,
      ]),
    });
  }

  return recurring.sort(
    (a, b) => new Date(b.lastSeen ?? 0) - new Date(a.lastSeen ?? 0),
  );
}

const DAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/**
 * Extract an explicitly stated day from capture text — "sign the form by
 * Friday", "call plumber tomorrow". Deliberately conservative: only today,
 * tomorrow, and bare weekday names count; anything vaguer stays unparsed
 * rather than guessed.
 *
 * @returns {{ label: string, daysAhead: number } | null}
 */
export function parseUpcomingDay(text, now = new Date()) {
  const value = String(text ?? "").toLowerCase();
  if (/\btoday\b/.test(value)) return { label: "today", daysAhead: 0 };
  if (/\btomorrow\b/.test(value)) return { label: "tomorrow", daysAhead: 1 };

  for (let i = 0; i < DAY_NAMES.length; i += 1) {
    if (new RegExp(`\\b${DAY_NAMES[i]}\\b`).test(value)) {
      const daysAhead = (((i - now.getDay()) % 7) + 7) % 7 || 7;
      const label = DAY_NAMES[i][0].toUpperCase() + DAY_NAMES[i].slice(1);
      return { label, daysAhead };
    }
  }
  return null;
}

/**
 * Open captures that mention a concrete upcoming day, soonest first. This is
 * the review's "upcoming load" surface — derived from the household's own
 * words, never invented deadlines.
 */
export function findUpcoming(items, now = new Date(), limit = 3) {
  const list = Array.isArray(items) ? items : [];
  const upcoming = [];
  for (const item of list) {
    if (item.pending || item.resolved) continue;
    const day = parseUpcomingDay(item.text, now);
    if (!day) continue;
    upcoming.push({ text: item.text, ...day });
  }
  return upcoming.sort((a, b) => a.daysAhead - b.daysAhead).slice(0, limit);
}

/**
 * Turn measured patterns into at most four gated, plain sentences.
 * Every gate exists so silence is preferred to a shaky claim.
 *
 * Priority per slot:
 *   1. theme observation — solo-carry (notices AND closes alone) beats
 *      plain concentration, because it describes the whole loop
 *   2. share-balance trend vs last month
 *   3. recurring responsibilities that never stick
 *   4. quiet hand-offs — finished by someone other than the noticer
 */
export function buildInsights(themes, recurringOpen, attribution = null, now = new Date()) {
  const insights = [];

  let themeObservation = null;
  for (const theme of themes) {
    const soloCarry =
      theme.count >= SOLO_CARRY_MIN_NOTICES &&
      theme.topShare >= CONCENTRATION_MIN_SHARE &&
      theme.people.length >= 2 &&
      theme.resolutions >= SOLO_CARRY_MIN_RESOLUTIONS &&
      theme.resolveTopKey === theme.topKey &&
      theme.resolveTopShare >= CONCENTRATION_MIN_SHARE;

    if (soloCarry) {
      const closedCount = Math.round(theme.resolveTopShare * theme.resolutions);
      const allOrMost = theme.topShare === 1 ? "all" : "most";
      // Every clause here names a stored fact and nothing else: who captured,
      // and who marked it done. "Handled", "carried" and "finished" are
      // deliberately absent — the board holds no evidence about who did the
      // work, and the starter asks rather than asserts.
      themeObservation = {
        id: `solo-carry:${theme.id}`,
        kind: "solo-carry",
        sentence: `${theme.label} runs end to end through ${theme.topName} right now: ${theme.topName} noticed ${allOrMost} of the ${theme.count}, and marked ${closedCount} of the ${theme.resolutions} done.`,
        starter: `Most ${theme.label.toLowerCase()} things seem to start and finish with you, ${theme.topName}. Does that match how it actually felt?`,
      };
      break; // solo-carry is the strongest claim available; stop looking
    }

    if (
      !themeObservation &&
      theme.count >= CONCENTRATION_MIN_NOTICES &&
      theme.topShare >= CONCENTRATION_MIN_SHARE &&
      theme.people.length >= 2
    ) {
      themeObservation = {
        id: `concentration:${theme.id}`,
        kind: "concentration",
        // Accurate as written: this is a count of captures, which is a fact.
        // The starter asks rather than concludes — noticing is not the same
        // thing as doing, and the copy never pretends otherwise.
        sentence: `${theme.label} was noticed ${theme.count} times this month — mostly by ${theme.topName}.`,
        starter: `${theme.topName} has been noticing most of the ${theme.label.toLowerCase()} things lately. Does that match how it actually felt?`,
      };
      // keep scanning: a later theme may still qualify for solo-carry
    }
  }
  if (themeObservation) insights.push(themeObservation);

  for (const theme of themes) {
    if (
      theme.previousCount >= TREND_MIN_PREV_COUNT &&
      typeof theme.previousBalance === "number" &&
      Math.abs(theme.balance - theme.previousBalance) >= BALANCE_TREND_DELTA
    ) {
      const moreShared = theme.balance > theme.previousBalance;
      insights.push({
        id: `trend:${theme.id}`,
        kind: "trend",
        // "Shared" here describes how the NOTICING was split, not who did the
        // work, so the sentence says so explicitly rather than leaving the
        // reader to assume the stronger claim.
        sentence: moreShared
          ? `${theme.label} has been noticed more evenly between you than last month.`
          : `${theme.label} has been noticed more by one of you than last month.`,
        starter: moreShared
          ? `${theme.label} is landing more evenly between you at the moment. Worth naming what changed?`
          : `${theme.label} keeps being noticed by one of you lately. Does that match what is actually happening?`,
      });
      break; // one trend observation is enough per review
    }
  }

  if (recurringOpen.length > 0) {
    const n = recurringOpen.length;
    // List is ordered most-recent-first; the age claim needs the OLDEST one,
    // which is a different entry whenever there is more than one.
    const latest = recurringOpen[0];
    const oldest = [...recurringOpen].sort(
      (a, b) => new Date(a.firstSeen ?? 0) - new Date(b.firstSeen ?? 0),
    )[0];
    // Age comes from real elapsed days, not from `weeksBack`.
    //
    // The engine clamps `weeksBack` to at least 1, so a responsibility first
    // seen two days ago and one seen nine days ago both produced "back for
    // over a week". A weekly cadence makes those genuinely different facts,
    // and the smaller one is the one where the claim does the most damage.
    const DAY = 86_400_000;
    const ageOf = (entry, referenceMs) => {
      const first = new Date(entry.firstSeen ?? 0).getTime();
      if (!Number.isFinite(first)) return "for a while now";
      const days = Math.max(0, Math.floor((referenceMs - first) / DAY));
      if (days < 7) return days <= 1 ? "since yesterday" : `for a few days`;
      const weeks = Math.floor(days / 7);
      return weeks === 1 ? "for over a week" : `for ${weeks} weeks`;
    };
    const referenceMs = new Date(now).getTime();
    insights.push({
      id: "recurring-open",
      kind: "recurring-open",
      // Both forms name an age: previously the plural form carried no detail
      // at all, so a long-standing loose end looked identical to a new one.
      sentence:
        n === 1
          ? `One recurring responsibility is still unresolved — “${latest.text}”, back ${ageOf(latest, referenceMs)}.`
          : `${n} recurring responsibilities keep coming back without sticking — the oldest, “${oldest.text}”, has been back ${ageOf(oldest, referenceMs)}.`,
      starter:
        n === 1
          ? `“${latest.text}” has come back more than once now. What would make it stick for good?`
          : `A few things keep coming back — “${latest.text}” among them. What would make them stick?`,
    });
  }

  // Quiet hand-offs: closed by someone other than the person who first
  // noticed. Framed as coordination working — recognition, not accusation.
  const handoffCount = themes.reduce((sum, theme) => sum + theme.handoffs, 0);
  if (handoffCount >= 2) {
    insights.push({
      id: "quiet-handoffs",
      kind: "handoff",
      // "Marked done by the other", not "finished by the other": the record
      // says who closed the item, which is not who did the work.
      sentence: `${handoffCount} things were noticed by one of you and marked done by the other.`,
      starter:
        "A few things moved from one of you noticing to the other closing them this month. Did that feel smooth to both of you?",
    });
  }

  // The one person-level claim about who is DOING work. It is emitted only
  // when the household has actually attributed enough items to two different
  // people, and every word in it comes from what they said. Without that
  // evidence this branch produces nothing at all — the product would rather stay
  // quiet than infer carrying from noticing.
  if (attribution?.canComparePeople) {
    const [first, second] = attribution.byPerson.filter((person) => person.enough);
    if (first) {
      const noun = first.count === 1 ? "thing" : "things";
      const even = Boolean(second && first.count === second.count);
      insights.push({
        id: "attributed-doing",
        kind: "attributed-doing",
        sentence: even
          ? `You marked ${first.count} ${noun} done and said who did ${first.count === 1 ? "it" : "them"}: ${first.name} ${first.count}, ${second.name} ${second.count}.`
          : `Where you have said who did the work, ${first.name} is named on ${first.count} ${noun} you marked done.`,
        starter:
          "This only counts the items you marked and said who did. Does that match how the month actually felt?",
      });
    }
  }

  return insights.slice(0, 4);
}

/**
 * Quiet forecast: when captures cluster on one weekday, name it gently.
 *
 * This is the review's soft look-ahead — derived only from when this
 * household actually noticed things over the last eight weeks, never from
 * invented deadlines. Language stays plain ("bins and packed lunches cluster
 * on Sunday night"), with no score, no assignment, and no urgency.
 *
 * Silence is preferred to a shaky claim: fewer than four recent notices,
 * fewer than three on the top day, or under a 40% share all return null.
 *
 * @returns {{ weekday: string, count: number, total: number, sentence: string } | null}
 */
export const FORECAST_MIN_ITEMS = 4;
export const FORECAST_MIN_DAY_COUNT = 3;
export const FORECAST_MIN_SHARE = 0.4;
export const FORECAST_WEEKS_BACK = 8;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function shortenExample(text) {
  const value = String(text ?? "").trim().replace(/\s+/g, " ");
  if (value.length <= 34) return value;
  return `${value.slice(0, 34).replace(/\s+\S*$/, "")}…`;
}

export function findQuietForecast(items, now = new Date()) {
  const list = Array.isArray(items) ? items : [];
  const nowMs = now.getTime();
  const cutoffMs = nowMs - FORECAST_WEEKS_BACK * WEEK_MS;
  const recent = [];
  for (const item of list) {
    if (item?.pending || !item?.created_at) continue;
    const createdMs = new Date(item.created_at).getTime();
    if (Number.isNaN(createdMs)) continue;
    if (createdMs < cutoffMs || createdMs > nowMs + CLOCK_SKEW_TOLERANCE_MS) continue;
    recent.push(item);
  }
  if (recent.length < FORECAST_MIN_ITEMS) return null;

  const byDay = [[], [], [], [], [], [], []];
  for (const item of recent) {
    byDay[new Date(item.created_at).getDay()].push(item);
  }
  let top = 0;
  for (let day = 1; day < 7; day += 1) {
    if (byDay[day].length > byDay[top].length) top = day;
  }
  const dayItems = byDay[top];
  const share = dayItems.length / recent.length;
  if (dayItems.length < FORECAST_MIN_DAY_COUNT || share < FORECAST_MIN_SHARE) {
    return null;
  }

  const eveningCount = dayItems.filter(
    (item) => new Date(item.created_at).getHours() >= 17,
  ).length;
  const isEvening = eveningCount / dayItems.length >= 0.5;
  const weekday = WEEKDAY_NAMES[top];

  const counts = new Map();
  for (const item of dayItems) {
    const key = normalizeNoticedText(item.text);
    if (!key) continue;
    const entry = counts.get(key) ?? {
      text: shortenExample(item.text),
      count: 0,
    };
    entry.count += 1;
    counts.set(key, entry);
  }
  const examples = [...counts.values()]
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, 2)
    .map((entry) => entry.text.replace(/[.!?,;:]+$/g, ""));

  let sentence;
  if (examples.length >= 2) {
    const [first, second] = examples;
    const head = first.charAt(0).toUpperCase() + first.slice(1);
    sentence = `${head} and ${second.toLowerCase()} cluster on ${weekday}${isEvening ? " night" : "s"}.`;
  } else if (examples.length === 1) {
    const head = examples[0].charAt(0).toUpperCase() + examples[0].slice(1);
    sentence = `${head} tends to cluster on ${weekday}${isEvening ? " night" : "s"}.`;
  } else {
    sentence = `Notices cluster on ${weekday}${isEvening ? " night" : "s"}.`;
  }

  return { weekday, count: dayItems.length, total: recent.length, sentence };
}

/**
 * Build the full monthly review shown inside the weekly review panel.
 *
 * @returns {{
 *   themes: Array,
 *   recurringOpen: Array,
 *   upcoming: Array,
 *   forecast: { weekday: string, count: number, total: number, sentence: string } | null,
 *   insights: Array,
 * }}
 */
export function buildMonthlyReview(items, now = new Date(), members = null, carries = []) {
  const list = Array.isArray(items) ? items : [];
  const thisStart = monthStart(now);
  const nextStart = monthStart(now, -1);
  const prevStart = monthStart(now, 1);

  const themes = aggregateThemes(list, thisStart.getTime(), nextStart.getTime());
  const previous = new Map(
    aggregateThemes(list, prevStart.getTime(), thisStart.getTime()).map(
      (theme) => [theme.id, theme],
    ),
  );

  for (const theme of themes) {
    const prior = previous.get(theme.id);
    theme.previousCount = prior?.count ?? 0;
    theme.previousBalance = prior?.balance ?? null;
  }

  const recurringOpen = findRecurringOpen(list, nextStart.getTime(), now, carries);

  // Who actually did the work is only knowable where the household said so.
  // Everything above counts captures and done-marks, which are facts; nothing
  // above may be read as "who carried it" without this evidence.
  const resolveDoer = createDoerResolver(members);
  const attribution = attributionEvidence(list, resolveDoer);

  return {
    themes,
    recurringOpen,
    upcoming: findUpcoming(list, now),
    forecast: findQuietForecast(list, now),
    insights: buildInsights(themes, recurringOpen, attribution, now),
    // Null unless the household has actually told us. The UI shows nothing at
    // all rather than falling back to a capture-derived guess.
    attributionSummary: describeAttribution(attribution),
    attribution,
    rhythms: buildRhythms(list, { now, minCaptures: 2 }),
  };
}

/**
 * One optional awareness-accuracy question with deterministic ground truth
 * derived from the household's own recorded history. Offered BEFORE the
 * monthly patterns are revealed so the answer cannot be read off them.
 *
 * When `reviewerName` is given (the signed-in member), ground truth is that
 * member's PARTNER's recorded activity — "which responsibility has your
 * partner had to bring up repeatedly" — not generic board memory. With no
 * reviewer, prompts stay household-generic and never claim partner semantics.
 *
 * Ambiguity rule: ties or thin evidence return null — never guess, never quiz.
 *
 * @returns {{ id, prompt, options: [{id,label}], correctId } | null}
 */
/**
 * ...
 * @param {object} review
 * @param {string|null} [reviewerName] signed-in member; enables partner semantics
 * @param {string|null} [reviewerUserId] stable signed-in user id when available
 * @returns {{ id: string, prompt: string, options: {id:string,label:string}[], correctId: string } | null}
 */
export function makeAwarenessQuestion(
  review,
  reviewerName = null,
  reviewerUserId = null,
) {
  const reviewer = typeof reviewerName === "string" ? reviewerName : null;
  const reviewerId =
    typeof reviewerUserId === "string" && reviewerUserId
      ? reviewerUserId
      : null;
  const recurring = Array.isArray(review?.recurringOpen)
    ? [...review.recurringOpen]
    : [];

  const othersCount = (entry, name, userId) =>
    (entry.noticedBy ?? [])
      .filter(([personName, , personUserId]) =>
        !sameIdentity(
          { name: personName, userId: personUserId ?? null },
          name,
          userId,
        ),
      )
      .reduce((sum, [, n]) => sum + n, 0);

  if (recurring.length >= 3 && reviewer) {
    const ranked = [...recurring].sort(
      (a, b) => othersCount(b, reviewer, reviewerId) - othersCount(a, reviewer, reviewerId),
    );
    const top = othersCount(ranked[0], reviewer, reviewerId);
    if (
      top >= 2 &&
      top > othersCount(ranked[1], reviewer, reviewerId) &&
      ranked[0].occurrences >= 2
    ) {
      return {
        type: "recurring-partner",
        questionVersion: AWARENESS_QUESTION_VERSION,
        id: `partner-recurring:${top}:${ranked[0].text.length}`,
        prompt:
          "Which responsibility has your partner had to bring up repeatedly?",
        options: ranked.slice(0, 3).map((entry) => ({
          id: entry.text,
          label: entry.text,
        })),
        correctId: ranked[0].text,
      };
    }
    return null;
  }

  if (recurring.length >= 3) {
    const ranked = recurring.sort((a, b) => b.occurrences - a.occurrences);
    if (ranked[0].occurrences > ranked[1].occurrences) {
      return {
        type: "recurring-household",
        questionVersion: AWARENESS_QUESTION_VERSION,
        id: `recurring:${ranked[0].text.length}:${ranked[0].occurrences}`,
        // The record shows how often a responsibility was CAPTURED, not that
        // it "needed reminders": nobody can see from the board whether a thing
        // was forgotten, only that it was written down again. Asking the
        // weaker, true question is what keeps the ground truth valid.
        prompt:
          "Which responsibility came up most often in your captures this month?",
        options: ranked.slice(0, 3).map((entry) => ({
          id: entry.text,
          label: entry.text,
        })),
        correctId: ranked[0].text,
      };
    }
    return null;
  }

  // The only probe whose ground truth about WHO DID THE WORK is genuinely
  // known rather than inferred: the household stated it. Offered only when
  // both people have attributed enough items, and phrased as "you said" so
  // the participant is answering from their own statements rather than being
  // asked to guess who was carrying. Every other probe type answers from
  // captures, which is a fact about writes, not about labour.
  if (review?.attribution?.canComparePeople && reviewer) {
    const ranked = [...review.attribution.byPerson].filter((person) => person.enough);
    if (ranked.length >= 2 && ranked[0].count > ranked[1].count) {
      return {
        type: "attributed-doer",
        questionVersion: AWARENESS_QUESTION_VERSION,
        id: `attributed:${ranked[0].name.length}:${ranked[0].count}`,
        prompt: "On the items where you said who actually did it, who did more?",
        options: ranked.slice(0, 2).map((person) => ({
          id: person.name,
          label: person.name,
        })),
        correctId: ranked[0].name,
      };
    }
  }

  const themes = Array.isArray(review?.themes) ? review.themes : [];
  const themeScore = (theme) =>
    reviewer
      ? theme.people
          .filter(
            (person) =>
              !sameIdentity(person, reviewer, reviewerId),
          )
          .reduce((sum, person) => sum + person.count, 0)
      : theme.count;

  if (themes.length >= 3 && themes[0].count >= 2) {
    const scored = [...themes]
      .map((t) => ({ t, s: themeScore(t) }))
      .sort((a, b) => b.s - a.s);
    if (scored[0].s < 2 || scored[0].s <= scored[1].s) return null;
    const top = scored[0].t;
    return {
      type: "theme-carried",
      questionVersion: AWARENESS_QUESTION_VERSION,
      id: `theme:${top.id}`,
      prompt: reviewer
        ? "Which kind of thing has your partner been noticing most this month?"
        : "Which kind of thing was recorded most this month?",
      options: scored.slice(0, 3).map(({ t }) => ({
        id: t.id,
        label: t.label,
      })),
      correctId: top.id,
    };
  }
  return null;
}

/** Score an answered awareness question. Returns null when skipped. */
export function scoreAwarenessAnswer(question, chosenId) {
  if (!question || chosenId === null || chosenId === undefined) return null;
  return chosenId === question.correctId;
}
