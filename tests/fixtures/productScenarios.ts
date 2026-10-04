/**
 * Product-validation household scenarios: realistic sequences of real
 * product actions, expressed through the actual service layer so the metric
 * model is tested against rows the app would genuinely produce.
 *
 * Every scenario returns the seats it exercised, and every helper takes the
 * real user ids — the seat dimension is derived server-side exactly as in
 * production, so these fixtures cannot accidentally test a shape the app
 * never writes.
 *
 * The service layer stamps wall-clock time, which would flatten every
 * scenario into "everything happened just now" and make retention and
 * week-boundary metrics untestable. `place` therefore rewrites a household's
 * rows onto an explicit past timeline — a fixture concern, never a product
 * one. Each scenario states its day offsets in creation order, so the
 * history it claims is exactly the history the metrics see.
 */

import {
  acceptInvitation,
  createHousehold,
  createInvitation,
  createItem,
  registerUser,
  setItemResolutionScope,
  setItemResolved,
} from "../../src/lib/server/noticed";
import { recordProductSignal, weekKeyOf } from "../../src/lib/server/signals";
import type { Database } from "../../src/lib/server/db";

export type Scenario = {
  a: string;
  b: string | null;
  householdId: string;
};

const DAY_MS = 86_400_000;

/**
 * A reference moment built from LOCAL date components. AGENTS.md: never pass
 * a UTC string to a week-boundary fixture — `2026-09-06T10:00:00Z` is Sunday
 * evening in UTC and Monday morning ahead of it, so a fixture built that way
 * passes locally and fails in CI.
 */
function local(y: number, m: number, d: number): Date {
  return new Date(y, m - 1, d, 10, 0, 0, 0);
}

/**
 * Put one table's rows for a household onto an explicit timeline.
 *
 * `dayOffsets` is parallel to that table's rows in insertion order; each row
 * lands at origin + offset days at 10:00 local. Signal week keys are
 * recomputed from the new time, so week-boundary metrics follow the story.
 */
export function place(
  db: Database,
  householdId: string,
  kind: "signals" | "items",
  origin: Date,
  dayOffsets: number[],
) {
  const table = kind === "signals" ? "product_signals" : "items";
  const rows = db
    .prepare(`SELECT id FROM ${table} WHERE household_id = ? ORDER BY rowid`)
    .all(householdId) as Array<{ id: string }>;

  rows.forEach((row, index) => {
    const at = new Date(origin.getTime() + (dayOffsets[index] ?? 0) * DAY_MS);
    at.setHours(10, 0, 0, 0);
    const iso = at.toISOString();
    if (kind === "signals") {
      db.prepare("UPDATE product_signals SET created_at = ?, week_key = ? WHERE id = ?").run(
        iso,
        weekKeyOf(at),
        row.id,
      );
    } else {
      db.prepare("UPDATE items SET created_at = ? WHERE id = ?").run(iso, row.id);
    }
  });
}

let scenarioSeq = 0;

/** Fresh accounts per scenario: a scenario must never collide with another. */
function scenarioEmails() {
  scenarioSeq += 1;
  return [`person-a-${scenarioSeq}@example.com`, `person-b-${scenarioSeq}@example.com`];
}

async function twoPeople(db: Database) {
  const [emailA, emailB] = scenarioEmails();
  const a = await registerUser(db, emailA, "correct-horse-battery-staple");
  const b = await registerUser(db, emailB, "correct-horse-battery-staple");
  return { a: a.id, b: b.id };
}

async function soloUser(db: Database) {
  const [email] = scenarioEmails();
  const a = await registerUser(db, email, "correct-horse-battery-staple");
  return { a: a.id };
}

/**
 * Healthy shared household: person A creates the household, person B joins,
 * both capture, both return across weeks, the review is deliberately opened
 * and completed, and attribution is used at least once.
 *
 * Signals in creation order: household_created, partner_invited,
 * partner_joined, first_capture, capture_created, capture_created,
 * capture_resolved, attribution_used, capture_created, review_opened(A),
 * review_opened(B), review_completed(A).
 */
export async function healthySharedHousehold(
  db: Database,
  origin = local(2026, 9, 6),
): Promise<Scenario> {
  const { a, b } = await twoPeople(db);
  const created = createHousehold(db, a, "Person A", "#6366f1");
  const invitation = createInvitation(db, a, created.householdId);
  acceptInvitation(db, b, invitation.token, "Person B", "#ec4899");

  createItem(db, a, created.householdId, "School form needs signing", "nonce-a1");
  createItem(db, b, created.householdId, "We are nearly out of washing tablets", "nonce-b1");

  const item = createItem(db, b, created.householdId, "Book the dentist", "nonce-b2");
  setItemResolved(db, b, item.id, true);
  setItemResolutionScope(db, b, item.id, "partner");

  createItem(db, a, created.householdId, "Bins go out tonight", "nonce-a2");
  for (const userId of [a, b]) {
    recordProductSignal(db, {
      householdId: created.householdId,
      name: "weekly_review_opened",
      userId,
      now: origin,
    });
  }
  recordProductSignal(db, {
    householdId: created.householdId,
    name: "weekly_review_completed",
    userId: a,
    now: origin,
  });

  // Two weeks of history: capture, capture, capture, then a shared review.
  place(db, created.householdId, "signals", origin, [0, 0, 0, 0, 1, 2, 2, 2, 7, 7, 7, 7]);
  place(db, created.householdId, "items", origin, [0, 1, 2, 7]);

  return { a, b, householdId: created.householdId };
}

/**
 * One-sided household: the partner joins, but only person A ever captures or
 * interacts. The product must not read this as shared usage.
 */
export async function oneSidedHousehold(db: Database): Promise<Scenario> {
  const { a, b } = await twoPeople(db);
  const created = createHousehold(db, a, "Person A", "#6366f1");
  const invitation = createInvitation(db, a, created.householdId);
  acceptInvitation(db, b, invitation.token, "Person B", "#ec4899");

  createItem(db, a, created.householdId, "School trip form needs signing", "nonce-a1");
  createItem(db, a, created.householdId, "Remember birthday present", "nonce-a2");
  createItem(db, a, created.householdId, "Renew the car insurance", "nonce-a3");

  const origin = local(2026, 9, 6);
  place(db, created.householdId, "signals", origin, [0, 0, 0, 0, 1, 2]);
  place(db, created.householdId, "items", origin, [0, 1, 2]);

  return { a, b, householdId: created.householdId };
}

/** Abandoned onboarding: a household is created and nothing else happens. */
export async function abandonedOnboarding(db: Database): Promise<Scenario> {
  const { a } = await soloUser(db);
  const created = createHousehold(db, a, "Person A", "#6366f1");
  place(db, created.householdId, "signals", local(2026, 9, 6), [0]);
  return { a, b: null, householdId: created.householdId };
}

/** Short-lived: captures on day one, then silence. */
export async function shortLivedHousehold(db: Database): Promise<Scenario> {
  const { a } = await soloUser(db);
  const created = createHousehold(db, a, "Person A", "#6366f1");
  createItem(db, a, created.householdId, "Need to book dentist", "nonce-a1");
  createItem(db, a, created.householdId, "Washing tablets", "nonce-a2");

  const origin = local(2026, 9, 6);
  place(db, created.householdId, "signals", origin, [0, 0, 0]);
  place(db, created.householdId, "items", origin, [0, 0]);

  return { a, b: null, householdId: created.householdId };
}

/**
 * Review-engaged: four weeks of capture activity, with the review
 * deliberately opened and completed in two of them, and the partner opening
 * it once too. Capture weeks outnumber deliberate opens — engagement is a
 * genuine proportion, not a raw total.
 */
export async function reviewEngagedHousehold(db: Database): Promise<Scenario> {
  const { a, b } = await twoPeople(db);
  const created = createHousehold(db, a, "Person A", "#6366f1");
  const invitation = createInvitation(db, a, created.householdId);
  acceptInvitation(db, b, invitation.token, "Person B", "#ec4899");

  createItem(db, a, created.householdId, "Plan the laundry for the week", "nonce-a1");
  createItem(db, b, created.householdId, "School uniform needs washing", "nonce-b1");
  createItem(db, a, created.householdId, "Bins go out tonight", "nonce-a2");
  createItem(db, a, created.householdId, "Bins go out tonight", "nonce-a3");
  createItem(db, a, created.householdId, "Bins go out tonight", "nonce-a4");

  const origin = local(2026, 8, 3);
  // Week 1: A opens and completes. Week 2: A opens and completes again, and
  // B opens. Weeks 3 and 4 are capture-only.
  for (const at of [new Date(origin.getTime() + 7 * DAY_MS), new Date(origin.getTime() + 14 * DAY_MS)]) {
    for (const name of ["weekly_review_opened", "weekly_review_completed"] as const) {
      recordProductSignal(db, { householdId: created.householdId, name, userId: a, now: at });
    }
  }
  recordProductSignal(db, {
    householdId: created.householdId,
    name: "weekly_review_opened",
    userId: b,
    now: new Date(origin.getTime() + 14 * DAY_MS),
  });

  place(db, created.householdId, "signals", origin, [0, 0, 0, 0, 1, 7, 14, 21, 7, 7, 14, 14, 14]);
  place(db, created.householdId, "items", origin, [0, 1, 7, 14, 21]);

  return { a, b, householdId: created.householdId };
}

/**
 * Review-ignored: repeat captures across three weeks, but the review is never
 * deliberately opened. Distinguishable from review-engaged without guessing.
 */
export async function reviewIgnoredHousehold(db: Database): Promise<Scenario> {
  const { a, b } = await twoPeople(db);
  const created = createHousehold(db, a, "Person A", "#6366f1");
  const invitation = createInvitation(db, a, created.householdId);
  acceptInvitation(db, b, invitation.token, "Person B", "#ec4899");

  for (let week = 0; week < 3; week += 1) {
    createItem(db, a, created.householdId, "Pack the packed lunches", `nonce-a-${week}`);
    createItem(db, b, created.householdId, "Replace the washing machine filter", `nonce-b-${week}`);
  }

  const origin = local(2026, 8, 3);
  place(db, created.householdId, "signals", origin, [0, 0, 0, 0, 1, 7, 8, 14, 15]);
  place(db, created.householdId, "items", origin, [0, 1, 7, 8, 14, 15]);

  return { a, b, householdId: created.householdId };
}
