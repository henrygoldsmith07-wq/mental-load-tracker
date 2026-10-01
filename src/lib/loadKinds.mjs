/**
 * What KIND of mental work a capture is — an axis Noticed does not yet have.
 *
 * `categories.mjs` answers "what is this about" (school, meals, pets). That is
 * a topic. It says nothing about the part that actually makes household
 * labour invisible: the difference between *doing* a thing and *carrying* it.
 *
 * The distinction this module draws is the one the mental-load literature
 * draws, in four kinds:
 *
 *   anticipation   seeing a need before it is urgent      "need to book term dates"
 *   identification working out what the options are       "look into after-school clubs"
 *   decision      choosing between them                   "decide which dentist"
 *   monitoring    checking it actually happened           "chase the form, did it go?"
 *
 * Anticipation and monitoring are the invisible pair. Nobody watches you do
 * them, they produce nothing to point at, and they do not stop. A household
 * where one person's captures are mostly those two is carrying a load that a
 * topic breakdown cannot show, because the topics may look perfectly even.
 *
 * Same rules as the rest of the derived layer: this is an observation, never a
 * score, a leaderboard, or an assignment, and the only action offered is
 * words. Text that matches nothing is left `null` rather than forced into a
 * kind — a wrong label here would be worse than no label.
 *
 * Kept free of I/O so `node --test` can exercise it with a fixed clock.
 */

/** Below this many classified captures, no distribution claim is made. */
export const KIND_MIN_ITEMS = 8;

/** Below this many captures from one person, they are not described alone. */
export const KIND_MIN_PER_PERSON = 5;

/** A person's invisible share must clear this to be worth naming. */
export const INVISIBLE_SHARE_THRESHOLD = 0.6;

/** The two kinds that leave nothing behind to point at. */
export const INVISIBLE_KINDS = ["anticipation", "monitoring"];

export const KINDS = [
  {
    id: "anticipation",
    label: "Anticipation",
    blurb: "Seeing a need before it is urgent",
    // Forward-looking language, and deadlines that have not arrived yet.
    patterns: [
      /\bneed(s|ed)? to\b/, /\bwe'?ll need\b/, /\bremember to\b/, /\bdon'?t forget\b/,
      /\bbook\b/, /\border\b/, /\brenew\b/, /\bbefore\b/, /\bahead\b/, /\bcoming up\b/,
      /\bupcoming\b/, /\bin advance\b/, /\bplan\b/, /\bprepare\b/, /\bget ready\b/,
      /\bnext (week|month|term|year)\b/, /\bby (monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/,
      /\brunning (low|out)\b/, /\bwe'?re out of\b/, /\bexpires?\b/, /\bdue\b/,
    ],
  },
  {
    id: "identification",
    label: "Working it out",
    blurb: "Finding what the options even are",
    patterns: [
      /\blook (in)?to\b/, /\bfind (out|a|an|somewhere|someone)\b/, /\bresearch\b/,
      /\bcompare\b/, /\boptions?\b/, /\bwork out\b/, /\bfigure out\b/, /\bwhich\b/,
      /\bwhere (to|do|can)\b/, /\bhow (to|do|much|many)\b/, /\bquote\b/, /\bprices?\b/,
      /\bask (around|about)\b/, /\bshop around\b/, /\bwhat'?s available\b/,
    ],
  },
  {
    id: "decision",
    label: "Deciding",
    blurb: "Choosing, and living with the choice",
    patterns: [
      /\bdecide\b/, /\bdecision\b/, /\bchoose\b/, /\bchoosing\b/, /\bpick\b/,
      /\bconfirm\b/, /\bagree\b/, /\bsign off\b/, /\bshall we\b/, /\bshould we\b/,
      /\bwhether\b/, /\bor not\b/, /\bsettle on\b/, /\bfinal(ise|ize)\b/,
    ],
  },
  {
    id: "monitoring",
    label: "Keeping track",
    blurb: "Checking it actually happened",
    patterns: [
      /\bcheck\b/, /\bchase\b/, /\bchasing\b/, /\bfollow(ed)? up\b/, /\bfollow-up\b/,
      /\bmake sure\b/, /\bmade sure\b/, /\bdid (he|she|they|we|you|it)\b/,
      /\bhas (he|she|they|it) \w+ed\b/, /\bstill (not|no|waiting|needs?|hasn'?t)\b/,
      /\bhasn'?t\b/, /\bhaven'?t\b/, /\bany (news|update|word)\b/, /\bremind(er|ing)?\b/,
      /\bkeep an eye\b/, /\bmonitor\b/, /\btrack\b/, /\bchase up\b/, /\boutstanding\b/,
    ],
  },
];

const KIND_BY_ID = new Map(KINDS.map((kind) => [kind.id, kind]));

/** Look up a kind's presentation details. Returns null for an unknown id. */
export function kindById(id) {
  const kind = KIND_BY_ID.get(id);
  return kind ? { id: kind.id, label: kind.label, blurb: kind.blurb } : null;
}

const normalize = (text) => String(text == null ? "" : text).toLowerCase().replace(/\s+/g, " ").trim();

function identityOf(item) {
  const name = String(item?.noticed_by || "").trim() || "Someone";
  const userId =
    typeof item?.created_by === "string" && item.created_by
      ? item.created_by
      : null;
  return {
    key: userId ? `user:${userId}` : `legacy:${name}`,
    userId,
    name,
  };
}

/**
 * Classify one capture.
 *
 * Where a capture matches more than one kind — "check whether we need to book"
 * genuinely is both — the one with the most matching cues wins, and ties break
 * toward the later stage of the cycle. Something already being monitored has
 * travelled further than something only anticipated, and calling it
 * anticipation would understate it.
 *
 * @returns {{ id: string, label: string, blurb: string, matches: number } | null}
 */
export function inferKind(text) {
  const value = normalize(text);
  if (!value) return null;

  let best = null;
  KINDS.forEach((kind, order) => {
    const matches = kind.patterns.reduce((count, re) => count + (re.test(value) ? 1 : 0), 0);
    if (!matches) return;
    if (!best || matches > best.matches || (matches === best.matches && order > best.order)) {
      best = { id: kind.id, label: kind.label, blurb: kind.blurb, matches, order };
    }
  });

  if (!best) return null;
  return { id: best.id, label: best.label, blurb: best.blurb, matches: best.matches };
}

/** True when a kind is one that leaves nothing behind to point at. */
export const isInvisibleKind = (id) => INVISIBLE_KINDS.includes(id);

/**
 * Household breakdown by kind, and by person within kind.
 *
 * `ready` is false until enough captures have been classified — an axis this
 * blunt needs a body of text before a split means anything. Counts are still
 * returned below the floor, because a count is a count.
 *
 * @param {Array} items captures with `text` and `noticed_by`
 * @param {{ minItems?: number }} [options]
 */
export function kindBreakdown(items, options = {}) {
  const minItems = options.minItems ?? KIND_MIN_ITEMS;
  const byKind = new Map(KINDS.map((kind) => [kind.id, { id: kind.id, label: kind.label, blurb: kind.blurb, count: 0, people: new Map() }]));
  let classified = 0;
  let unclassified = 0;

  for (const item of items || []) {
    const kind = inferKind(item?.text);
    if (!kind) { unclassified += 1; continue; }
    classified += 1;
    const bucket = byKind.get(kind.id);
    bucket.count += 1;
    const person = identityOf(item);
    const existing = bucket.people.get(person.key) || { ...person, count: 0 };
    existing.count += 1;
    existing.name = person.name;
    bucket.people.set(person.key, existing);
  }

  const kinds = KINDS.map((kind) => {
    const bucket = byKind.get(kind.id);
    return {
      id: bucket.id,
      label: bucket.label,
      blurb: bucket.blurb,
      count: bucket.count,
      share: classified ? bucket.count / classified : 0,
      invisible: isInvisibleKind(bucket.id),
      people: [...bucket.people.values()]
        .sort((a, b) =>
          b.count - a.count ||
          a.name.localeCompare(b.name) ||
          a.key.localeCompare(b.key)
        ),
    };
  });

  const invisibleCount = kinds.filter((k) => k.invisible).reduce((sum, k) => sum + k.count, 0);

  return {
    ready: classified >= minItems,
    classified,
    unclassified,
    needed: Math.max(0, minItems - classified),
    kinds,
    invisibleCount,
    invisibleShare: classified ? invisibleCount / classified : 0,
  };
}

/**
 * Per-person split between the invisible kinds and the rest.
 *
 * Returned sorted by invisible share, but deliberately NOT as a ranking to
 * display as one: the caller is expected to state it as an observation. A
 * person below `minPerPerson` captures is included with `enough: false` so the
 * UI can show them without describing them.
 */
export function invisibleLoadByPerson(items, options = {}) {
  const minPerPerson = options.minPerPerson ?? KIND_MIN_PER_PERSON;
  const people = new Map();

  for (const item of items || []) {
    const kind = inferKind(item?.text);
    if (!kind) continue;
    const person = identityOf(item);
    const entry = people.get(person.key) || {
      ...person,
      total: 0,
      invisible: 0,
      byKind: {},
    };
    entry.total += 1;
    entry.name = person.name;
    if (isInvisibleKind(kind.id)) entry.invisible += 1;
    entry.byKind[kind.id] = (entry.byKind[kind.id] || 0) + 1;
    people.set(person.key, entry);
  }

  return [...people.values()]
    .map((entry) => ({
      ...entry,
      enough: entry.total >= minPerPerson,
      invisibleShare: entry.total ? entry.invisible / entry.total : 0,
    }))
    .sort((a, b) => b.invisibleShare - a.invisibleShare || b.total - a.total || a.name.localeCompare(b.name));
}

/**
 * One observation, in words, or null when the evidence does not support one.
 *
 * Never says who should do what. The strongest thing it will say is that one
 * person's captures are mostly the kinds nobody sees, and asks whether the
 * pair had noticed — which is the whole product.
 */
export function buildKindObservation(items, options = {}) {
  const breakdown = kindBreakdown(items, options);
  if (!breakdown.ready) return null;

  const people = invisibleLoadByPerson(items, options).filter((person) => person.enough);
  const carrier = people[0];

  const carrierNameIsAmbiguous =
    carrier && people.some((person) => person.key !== carrier.key && person.name === carrier.name);

  if (
    carrier &&
    people.length > 1 &&
    !carrierNameIsAmbiguous &&
    carrier.invisibleShare >= (options.threshold ?? INVISIBLE_SHARE_THRESHOLD)
  ) {
    const others = people.slice(1);
    const lowest = others[others.length - 1];
    return {
      id: "invisible-concentration",
      kind: "invisible",
      // Every number here counts one person's CAPTURES and describes how they
      // read. It does not say who is doing the remembering: the board records
      // who wrote a thing down, never who then did it, and this copy keeps
      // that line. The previous wording — "seems to be doing most of the
      // remembering" — turned a count of writes into a verdict about labour.
      observation: `${Math.round(carrier.invisibleShare * 100)}% of the things ${carrier.name} captured read as anticipating or keeping track — the parts that leave nothing to point at. For ${lowest.name} it was ${Math.round(lowest.invisibleShare * 100)}%.`,
      starter: `${Math.round(carrier.invisibleShare * 100)}% of what ${carrier.name} has written down reads as remembering and checking. Had you both noticed that?`,
    };
  }

  if (breakdown.invisibleShare >= (options.threshold ?? INVISIBLE_SHARE_THRESHOLD)) {
    return {
      id: "invisible-majority",
      kind: "invisible",
      observation: `${Math.round(breakdown.invisibleShare * 100)}% of this household's captures read as anticipating or keeping track, rather than deciding or working something out.`,
      starter: "Most of what gets written down here reads as remembering and checking. Is that what the week actually feels like?",
    };
  }

  const busiest = [...breakdown.kinds].sort((a, b) => b.count - a.count)[0];
  if (!busiest || !busiest.count) return null;
  return {
    id: "kind-concentration",
    kind: busiest.id,
    observation: `Most captures were ${busiest.label.toLowerCase()} — ${busiest.blurb.toLowerCase()}.`,
    // "the effort" is the other person in this sentence, and the board cannot
    // see where effort goes; ask what it felt like instead.
    starter: `A lot of what lands on the board reads as ${busiest.label.toLowerCase()}. Is that how the month actually felt?`,
  };
}
