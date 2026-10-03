/**
 * Synthetic household histories for exercising the insight system.
 *
 * Eight realistic shapes of household, built from LOCAL date components so
 * week boundaries are stable on any machine (a UTC string fixture would shift
 * a day on a box ahead of Greenwich and pass locally while failing in CI).
 *
 * Each entry is a plain Item-shaped row exactly as the server would return it:
 * the insight libraries read `created_by` for who captured, `resolved_by` /
 * `resolved_by_user_id` for who marked done, and `resolution_scope` for who
 * actually did the work — three separate facts that these fixtures keep
 * separate on purpose. A fixture that conflates them would hide exactly the
 * overclaiming bug the product guards against.
 *
 * Fixed reference date: Wednesday 2026-08-26. Weeks run Sunday–Saturday.
 */

/** @typedef {import("../src/lib/types").Item} Item */

export const REFERENCE_DATE = new Date(2026, 7, 26, 12, 0, 0);

const ALEX = {
  userId: "user-alex",
  name: "Alex",
  color: "#6366f1",
};
const SAM = {
  userId: "user-sam",
  name: "Sam",
  color: "#ec4899",
};

/**
 * Build a timestamp from LOCAL components. Never pass a UTC string:
 * `new Date("2026-08-23T20:00:00Z")` is Monday morning in a UTC+2 browser and
 * every week boundary in the product is local.
 */
function localDate(weeksAgo, weekday, hour = 9, minute = 15) {
  // Weekday 0 is the Sunday that starts the week `weeksAgo` weeks back.
  const date = new Date(REFERENCE_DATE);
  date.setHours(hour, minute, 0, 0);
  date.setDate(date.getDate() - date.getDay() - 7 * weeksAgo + weekday);
  return date.toISOString();
}

let fixtureSeq = 0;

/**
 * @param {object} person
 * @param {string} text
 * @param {number} weeksAgo
 * @param {number} weekday
 * @param {(number | {resolved?: boolean, by?: object, scope?: "me"|"partner"|"together"|"unsure"|null, hoursAgo?: number, hour?: number})} [done]
 */
function capture(person, text, weeksAgo, weekday, done = undefined) {
  fixtureSeq += 1;
  const spec = typeof done === "number" ? { resolved: true, hoursAgo: done } : (done ?? {});
  const createdAt = localDate(weeksAgo, weekday, spec.hour ?? 9);
  // Passing a `done` spec at all means the item was marked done: the spec
  // only carries WHO marked it and the optional attribution on top.
  const resolved = spec.resolved ?? done !== undefined;
  const marker = spec.by ?? person;
  const resolvedAt = resolved
    ? new Date(new Date(createdAt).getTime() + (spec.hoursAgo ?? 4) * 3_600_000).toISOString()
    : null;

  return {
    id: `fixture-${String(fixtureSeq).padStart(3, "0")}`,
    household_id: spec.householdId ?? "fixture-household",
    text,
    noticed_by: person.name,
    noticed_by_color: person.color,
    created_by: person.userId,
    created_at: createdAt,
    resolved,
    resolved_by: resolved ? marker.name : null,
    resolved_by_user_id: resolved ? marker.userId : null,
    resolved_at: resolvedAt,
    resolution_scope: spec.scope ?? null,
    client_nonce: null,
    pending: false,
  };
}

function reset() {
  fixtureSeq = 0;
}

/**
 * Balanced household: both partners capture regularly, and both actually
 * answer "who did it", so person-level claims about doing work have evidence.
 */
export function balancedHousehold() {
  reset();
  return [
    capture(ALEX, "School form needs signing", 0, 0, { by: ALEX, scope: "me", hoursAgo: 2 }),
    capture(SAM, "Book the dentist", 0, 1, { by: ALEX, scope: "partner", hoursAgo: 26 }),
    capture(ALEX, "We are nearly out of washing tablets", 0, 2, { by: SAM, scope: "me", hoursAgo: 3 }),
    capture(SAM, "Birthday present for Mum", 0, 3, { by: SAM, scope: "partner", hoursAgo: 20 }),
    capture(ALEX, "Bins go out tonight", 1, 0, { by: SAM, scope: "together", hoursAgo: 3 }),
    capture(SAM, "Book the dentist", 1, 2, { by: SAM, scope: "me", hoursAgo: 5 }),
    capture(ALEX, "School trip form", 1, 4, { by: ALEX, scope: "me", hoursAgo: 6 }),
    capture(SAM, "Replace the washing machine filter", 2, 1, { by: ALEX, scope: "partner", hoursAgo: 30 }),
    capture(ALEX, "Bins go out tonight", 2, 0, { by: ALEX, scope: "together", hoursAgo: 2 }),
    capture(SAM, "Remember the parent evening", 3, 3, { by: SAM, scope: "me", hoursAgo: 8 }),
  ];
}

/**
 * One-sided capture: Alex writes nearly everything down, but attribution is
 * genuinely mixed — the board says who noticed, not who carried it, and the
 * insight layer must not blur the two.
 */
export function oneSidedCaptureHousehold() {
  reset();
  return [
    capture(ALEX, "School form needs signing", 0, 0, { by: ALEX, scope: "partner", hoursAgo: 3 }),
    capture(ALEX, "Call the plumber about the boiler", 0, 1, { by: ALEX, scope: "me", hoursAgo: 20 }),
    capture(ALEX, "We are out of bin bags", 0, 2, { by: SAM, scope: "partner", hoursAgo: 2 }),
    capture(SAM, "Collect the parcel", 0, 4, { by: SAM, scope: "me", hoursAgo: 5 }),
    capture(ALEX, "Dentist reminder came through", 1, 0, { by: ALEX, scope: "me", hoursAgo: 4 }),
    capture(ALEX, "Pay the window cleaner", 1, 2, { by: ALEX, scope: "partner", hoursAgo: 8 }),
    capture(ALEX, "School shoes are too small", 2, 1, { by: ALEX, scope: "me", hoursAgo: 6 }),
    capture(ALEX, "Bins go out tonight", 2, 0, { by: SAM, scope: "together", hoursAgo: 2 }),
    capture(ALEX, "Renew the car insurance", 3, 2, { by: ALEX, scope: "partner", hoursAgo: 30 }),
  ];
}

/** Sparse household: three captures in a month. Insights should say almost nothing. */
export function sparseHousehold() {
  reset();
  return [
    capture(ALEX, "Fix the squeaky gate", 1, 3, { by: ALEX, scope: "me", hoursAgo: 4 }),
    capture(SAM, "We need milk", 3, 1, 2),
    capture(ALEX, "Book a haircut", 2, 5),
  ];
}

/**
 * Repeating responsibilities: the same few real household rhythms come back
 * across several weeks — the shape the rhythm engine should recognise and the
 * forecast should project.
 */
export function repeatingResponsibilitiesHousehold() {
  reset();
  const rows = [];
  for (let weeksAgo = 0; weeksAgo < 4; weeksAgo += 1) {
    rows.push(
      capture(ALEX, "Plan the laundry for the week", weeksAgo, 0, { by: ALEX, scope: "me", hoursAgo: 3 }),
      capture(SAM, "School uniform needs washing", weeksAgo, 2, { by: SAM, scope: "me", hoursAgo: 4 }),
      capture(ALEX, "Bins go out tonight", weeksAgo, 0, { by: SAM, scope: "together", hoursAgo: 1 }),
      capture(SAM, "Pack the packed lunches", weeksAgo, 1, { by: ALEX, scope: "partner", hoursAgo: 2 }),
    );
  }
  return rows;
}

/** Irregular household: lots of unrelated one-offs. Almost nothing recurs. */
export function irregularHousehold() {
  reset();
  return [
    capture(ALEX, "Find the passport for the trip", 0, 0, { by: ALEX, scope: "me", hoursAgo: 5 }),
    capture(SAM, "Grandad's hearing aid battery", 0, 2, { by: SAM, scope: "me", hoursAgo: 3 }),
    capture(ALEX, "The tap in the upstairs bathroom drips", 1, 1, { by: ALEX, scope: "partner", hoursAgo: 20 }),
    capture(SAM, "Return the library books", 1, 4, { by: SAM, scope: "me", hoursAgo: 4 }),
    capture(ALEX, "Sorted the loft boxes", 2, 2, { by: ALEX, scope: "together", hoursAgo: 30 }),
    capture(SAM, "Cat's vaccination letter", 3, 0, { by: SAM, scope: "me", hoursAgo: 6 }),
  ];
}

/**
 * Same-name partners: both members are called Alex but have different stable
 * user ids. Identity must key on the ids, never the display names.
 */
export function sameNamePartnersHousehold() {
  reset();
  const otherAlex = { ...SAM, name: "Alex" };
  return [
    capture(ALEX, "School form needs signing", 0, 0, { by: ALEX, scope: "me", hoursAgo: 2 }),
    capture(otherAlex, "Book the dentist", 0, 1, { by: otherAlex, scope: "me", hoursAgo: 6 }),
    capture(ALEX, "Bins go out tonight", 1, 0, { by: otherAlex, scope: "partner", hoursAgo: 3 }),
    capture(otherAlex, "Birthday present for Mum", 1, 3, { by: ALEX, scope: "partner", hoursAgo: 20 }),
    capture(ALEX, "We are nearly out of washing tablets", 2, 2, { by: ALEX, scope: "me", hoursAgo: 4 }),
  ];
}

/**
 * Low-attribution household: items genuinely get marked done, but the
 * household rarely says who did them. The insight layer must stay at household
 * level and never imply anything about who carries more.
 */
export function lowAttributionHousehold() {
  reset();
  return [
    capture(ALEX, "School form needs signing", 0, 0, { by: SAM, hoursAgo: 3 }),
    capture(SAM, "Book the dentist", 0, 1, { by: SAM, hoursAgo: 20 }),
    capture(ALEX, "We are nearly out of washing tablets", 0, 2, { by: ALEX, hoursAgo: 2 }),
    capture(SAM, "Bins go out tonight", 1, 0, { by: ALEX, hoursAgo: 3 }),
    capture(ALEX, "Pay the window cleaner", 1, 3, { by: ALEX, hoursAgo: 5 }),
    capture(SAM, "Dentist reminder came through", 2, 1, { by: SAM, hoursAgo: 4 }),
    capture(ALEX, "Fix the squeaky gate", 3, 2),
  ];
}

/**
 * Offline-heavy household: many captures arrive in bursts through queued
 * retries. Queued writes are ordinary rows once they land — the burst shape is
 * what history sees — so the fixture groups several captures on one day in one
 * stretch. The system must treat the resulting history exactly like any other,
 * while the pending-queue layer stays honest about what is unsynced.
 */
export function offlineHeavyHousehold() {
  reset();
  const rows = [];
  // A morning of queued captures flushed in one burst on the same weekday.
  for (let weeksAgo = 0; weeksAgo < 4; weeksAgo += 1) {
    rows.push(
      capture(ALEX, "School form needs signing", weeksAgo, 1, { by: ALEX, scope: "me", hoursAgo: 2, hour: 8 }),
      capture(ALEX, "Remember swimming kits", weeksAgo, 1, { by: ALEX, scope: "me", hoursAgo: 2, hour: 8 }),
      capture(SAM, "Book the dentist", weeksAgo, 1, { by: SAM, scope: "partner", hoursAgo: 2, hour: 8 }),
      capture(SAM, "We are nearly out of washing tablets", weeksAgo, 1, { by: SAM, scope: "me", hoursAgo: 2, hour: 9 }),
      capture(ALEX, "Bins go out tonight", weeksAgo, 0, { by: SAM, scope: "together", hoursAgo: 1, hour: 18 }),
    );
  }
  return rows;
}

/** Membership rows matching the fixtures, for doer resolution. */
export const FIXTURE_MEMBERS = [
  { user_id: ALEX.userId, display_name: ALEX.name, color: ALEX.color },
  { user_id: SAM.userId, display_name: SAM.name, color: SAM.color },
];

/** For the same-name household: both display names identical, ids distinct. */
export const SAME_NAME_MEMBERS = [
  { user_id: ALEX.userId, display_name: "Alex", color: ALEX.color },
  { user_id: SAM.userId, display_name: "Alex", color: SAM.color },
];

export const HOUSEHOLDS = {
  balanced: balancedHousehold,
  oneSidedCapture: oneSidedCaptureHousehold,
  sparse: sparseHousehold,
  repeatingResponsibilities: repeatingResponsibilitiesHousehold,
  irregular: irregularHousehold,
  sameNamePartners: sameNamePartnersHousehold,
  lowAttribution: lowAttributionHousehold,
  offlineHeavy: offlineHeavyHousehold,
};
