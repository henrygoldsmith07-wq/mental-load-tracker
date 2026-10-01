import { randomBytes, randomUUID } from "node:crypto";
import type { Database } from "./db";
import { requireMember } from "./membership";

/**
 * The research layer's only server-side piece: household-consistent,
 * immutable study assignment.
 *
 * Assignment is stored per HOUSEHOLD, not per person, so two partners in the
 * same household always see the same arm — otherwise the comparison the study
 * relies on would not mean anything. The row is created once and never
 * updated: a household that changes its arm would invalidate every observation
 * already attributed to it.
 */

export const STUDY_VERSION = "noticed-review-v4";

export type HouseholdAssignment = {
  household_study_id: string;
  household_id: string;
  arm: "insight" | "control";
  assigned_at: string;
  study_version: string;
};

export function enrollStudy(
  db: Database,
  userId: string,
  householdId: string,
): HouseholdAssignment {
  requireMember(db, householdId, userId);
  const existing = db.prepare(
    "SELECT * FROM study_household_assignments WHERE household_id = ?",
  ).get(householdId) as HouseholdAssignment | undefined;
  if (existing) return existing;

  const row: HouseholdAssignment = {
    household_study_id: randomUUID(),
    household_id: householdId,
    // One unbiased byte, read once, at assignment. Never re-rolled.
    arm: randomBytes(1)[0]! < 128 ? "insight" : "control",
    assigned_at: new Date().toISOString(),
    study_version: STUDY_VERSION,
  };
  try {
    db.prepare(`INSERT INTO study_household_assignments
      (household_study_id, household_id, arm, assigned_at, study_version)
      VALUES (?, ?, ?, ?, ?)`)
      .run(
        row.household_study_id,
        row.household_id,
        row.arm,
        row.assigned_at,
        row.study_version,
      );
    return row;
  } catch (error) {
    // Two members enrolling at once: the first writer wins, the loser reads it.
    if (!String(error).includes("UNIQUE constraint failed")) throw error;
    return db.prepare(
      "SELECT * FROM study_household_assignments WHERE household_id = ?",
    ).get(householdId) as HouseholdAssignment;
  }
}

export function readStudyAssignment(
  db: Database,
  userId: string,
  householdId: string,
): HouseholdAssignment | null {
  requireMember(db, householdId, userId);
  const row = db.prepare(
    "SELECT * FROM study_household_assignments WHERE household_id = ?",
  ).get(householdId) as HouseholdAssignment | undefined;
  return row ?? null;
}
