import type { Database } from "./db";
import { assert } from "./errors";

/**
 * The one place authorization decisions are made.
 *
 * Every household-scoped read and write in the service layer goes through
 * `requireMember` or `requireOwner`. Household ids and invitation URLs are
 * never treated as authorization: a caller proves who they are with a session,
 * and this module proves what that user may do to this household.
 */

export type MembershipRow = {
  household_id: string;
  household_name: string;
  user_id: string;
  role: "owner" | "member";
  display_name: string;
  color: string;
  created_at: string;
  updated_at: string;
};

/** Noticed is a two-person product on purpose; see README "Product scope". */
export const HOUSEHOLD_MAX_MEMBERS = 2;

export function membershipRow(
  db: Database,
  householdId: string,
  userId: string,
): MembershipRow | undefined {
  return db.prepare(`SELECT m.*, h.name AS household_name
    FROM household_memberships m JOIN households h ON h.id = m.household_id
    WHERE m.household_id = ? AND m.user_id = ?`)
    .get(householdId, userId) as MembershipRow | undefined;
}

export function countMembershipsForUser(db: Database, userId: string): number {
  const row = db.prepare(
    "SELECT COUNT(*) AS count FROM household_memberships WHERE user_id = ?",
  ).get(userId) as { count: number };
  return Number(row.count);
}

export function countHouseholdMembers(db: Database, householdId: string): number {
  const row = db.prepare(
    "SELECT COUNT(*) AS count FROM household_memberships WHERE household_id = ?",
  ).get(householdId) as { count: number };
  return Number(row.count);
}

/** Prove membership. 404 rather than 403 keeps household existence unconfirmable. */
export function requireMember(db: Database, householdId: string, userId: string): MembershipRow {
  const row = membershipRow(db, householdId, userId);
  assert(row, 404, "household_not_found", "Household not found");
  return row;
}

/** Prove membership AND the owner role, for household administration only. */
export function requireOwner(db: Database, householdId: string, userId: string): MembershipRow {
  const row = requireMember(db, householdId, userId);
  assert(row.role === "owner", 403, "owner_required", "Only the household owner can do that");
  return row;
}

/**
 * Enforce the product's two structural limits in one place: one household per
 * account, two people per household. Both exist to keep Noticed a shared
 * memory rather than a group task manager.
 */
export function requireAvailableHouseholdSlot(
  db: Database,
  userId: string,
  householdId?: string,
) {
  if (householdId && membershipRow(db, householdId, userId)) return;
  assert(
    countMembershipsForUser(db, userId) === 0,
    409,
    "household_membership_exists",
    "Noticed supports one household per account; leave your current household before joining another",
  );
  if (householdId) {
    assert(
      countHouseholdMembers(db, householdId) < HOUSEHOLD_MAX_MEMBERS,
      409,
      "household_full",
      "Noticed households are designed for two people",
    );
  }
}
