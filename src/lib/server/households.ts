import { randomUUID } from "node:crypto";
import type { Database } from "./db";
import { transaction } from "./db";
import { BackendError, assert } from "./errors";
import { recordDeletionEvent, recordEvent } from "./audit";
import { recordProductSignal } from "./signals";
import {
  countHouseholdMembers,
  countMembershipsForUser,
  membershipRow,
  requireAvailableHouseholdSlot,
  requireMember,
  requireOwner,
  type MembershipRow,
} from "./membership";
import { requireIdentity } from "./validation";

/**
 * Households: creation, membership, ownership, and removal.
 *
 * The single-partial-index constraint `household_one_owner_idx` means a
 * household can never have zero owners, so every path that could take the last
 * owner away has to either transfer first or refuse. That is the whole point of
 * handling it here rather than in the route.
 */

export function listMemberships(
  db: Database,
  userId: string,
  preferredHouseholdId?: string | null,
) {
  return db.prepare(`SELECT m.*, h.name AS household_name
    FROM household_memberships m JOIN households h ON h.id = m.household_id
    WHERE m.user_id = ? ${preferredHouseholdId ? "AND m.household_id = ?" : ""}
    ORDER BY m.created_at LIMIT 1`)
    .all(...(preferredHouseholdId ? [userId, preferredHouseholdId] : [userId])) as MembershipRow[];
}

export function listHouseholdMembers(db: Database, userId: string, householdId: string) {
  requireMember(db, householdId, userId);
  return db.prepare(`SELECT user_id, role, display_name, color, created_at, updated_at
    FROM household_memberships
    WHERE household_id = ?
    ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, created_at, user_id`)
    .all(householdId);
}

export function createHousehold(
  db: Database,
  userId: string,
  displayName: unknown,
  color: unknown,
) {
  const identity = requireIdentity(displayName, color);
  const householdId = randomUUID();
  const now = new Date().toISOString();
  return transaction(db, () => {
    requireAvailableHouseholdSlot(db, userId);
    db.prepare("INSERT INTO households (id, name, created_at) VALUES (?, 'Our household', ?)")
      .run(householdId, now);
    db.prepare(`INSERT INTO household_memberships
      (household_id, user_id, role, display_name, color, created_at, updated_at)
      VALUES (?, ?, 'owner', ?, ?, ?, ?)`)
      .run(householdId, userId, identity.displayName, identity.color, now, now);
    recordEvent(db, householdId, "household_created", userId, userId);
    recordProductSignal(db, { householdId, name: "household_created", userId });
    return { householdId, householdName: "Our household", role: "owner" as const };
  });
}

/**
 * Claim a v1 household by its migration code.
 *
 * Only ever available when `NOTICED_ENABLE_LEGACY_CLAIM=1`: the endpoint is
 * fail-closed so an operator cannot forget to switch it off once the migration
 * window closes. A household can only be claimed once, and only while empty.
 */
export function claimLegacyHousehold(
  db: Database,
  userId: string,
  legacyCode: unknown,
  displayName: unknown,
  color: unknown,
) {
  assert(typeof legacyCode === "string" && legacyCode.trim(), 400, "invalid_legacy_code", "Legacy code is required");
  const identity = requireIdentity(displayName, color);
  return transaction(db, () => {
    requireAvailableHouseholdSlot(db, userId);
    const household = db.prepare(`SELECT id, name FROM households WHERE legacy_code = ?
      AND legacy_claimed_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM household_memberships m WHERE m.household_id = households.id
      )`).get(legacyCode.trim()) as { id: string; name: string } | undefined;
    assert(household, 400, "legacy_claim_failed", "That legacy household could not be migrated");
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO household_memberships
      (household_id, user_id, role, display_name, color, created_at, updated_at)
      VALUES (?, ?, 'owner', ?, ?, ?, ?)`)
      .run(household.id, userId, identity.displayName, identity.color, now, now);
    db.prepare("UPDATE households SET legacy_claimed_at = ? WHERE id = ?").run(now, household.id);
    // Seats come from this event's actor, so a claimed household needs one too
    // or its partner could take seat 0 on a membership timestamp tie.
    recordEvent(db, household.id, "household_created", userId, userId);
    return { householdId: household.id, householdName: household.name, role: "owner" as const };
  });
}

/**
 * Clear every carry held by a member who is leaving this household.
 *
 * The `carried_by_user_id` foreign key uses ON DELETE SET NULL (items) or
 * ON DELETE CASCADE (responsibilities), both of which fire only when the *user
 * row* is deleted — and removing a member deletes their membership, not their
 * account. So without this explicit step a member who was removed (or who left
 * voluntarily) would keep appearing as "is carrying this" on rows the
 * surviving partner still reads, naming someone who is no longer in the
 * household.
 *
 * The responsibility rows matter beyond the stale label: the table is unique
 * per household and label, so a ghost carry also blocks the remaining partner
 * from ever claiming that standing responsibility themselves — they can
 * neither take it over nor put it down. Called from both departure paths.
 */
function clearCarriesForMember(db: Database, householdId: string, userId: string) {
  db.prepare(
    "UPDATE items SET carried_by_user_id = NULL, carried_at = NULL WHERE household_id = ? AND carried_by_user_id = ?",
  ).run(householdId, userId);
  db.prepare(
    "DELETE FROM responsibility_carries WHERE household_id = ? AND carried_by_user_id = ?",
  ).run(householdId, userId);
}

export function removeMember(
  db: Database,
  ownerId: string,
  householdId: string,
  targetUserId: string,
) {
  requireOwner(db, householdId, ownerId);
  // One transaction: the membership delete, the carry clear, the audit event
  // and the session revocation are one fact. A failure part-way through must
  // not leave a removed partner with a live session, a stale carry on the
  // board, or an audit trail that says they left while the row is still there.
  return transaction(db, () => {
    const result = db.prepare(
      "DELETE FROM household_memberships WHERE household_id = ? AND user_id = ? AND role = 'member'",
    ).run(householdId, targetUserId);
    if (result.changes) {
      clearCarriesForMember(db, householdId, targetUserId);
      recordEvent(db, householdId, "member_removed", ownerId, targetUserId);
      revokeSessionsFor(db, targetUserId);
    }
    return result.changes === 1;
  });
}

export function transferOwnership(
  db: Database,
  ownerId: string,
  householdId: string,
  targetUserId: string,
) {
  requireOwner(db, householdId, ownerId);
  const target = membershipRow(db, householdId, targetUserId);
  assert(target?.role === "member", 400, "invalid_new_owner", "Ownership transfer requires an existing member");
  return transaction(db, () => {
    const now = new Date().toISOString();
    // Demote first: the partial unique index permits only one owner at a time.
    db.prepare(
      "UPDATE household_memberships SET role = 'member', updated_at = ? WHERE household_id = ? AND user_id = ?",
    ).run(now, householdId, ownerId);
    db.prepare(
      "UPDATE household_memberships SET role = 'owner', updated_at = ? WHERE household_id = ? AND user_id = ?",
    ).run(now, householdId, targetUserId);
    recordEvent(db, householdId, "ownership_transferred", ownerId, targetUserId);
    return true;
  });
}

export function leaveHousehold(db: Database, userId: string, householdId: string) {
  const row = requireMember(db, householdId, userId);
  if (row.role === "owner") {
    assert(
      countHouseholdMembers(db, householdId) === 1,
      409,
      "transfer_required",
      "Transfer ownership to your partner, or delete the household, before leaving it",
    );
    return transaction(db, () => {
      recordDeletionEvent(db, {
        householdId,
        householdName: row.household_name,
        actorUserId: userId,
        reason: "owner_left",
      });
      db.prepare("DELETE FROM households WHERE id = ?").run(householdId);
      revokeSessionsFor(db, userId);
      return true;
    });
  }
  return transaction(db, () => {
    recordEvent(db, householdId, "member_removed", userId, userId, { how: "left" });
    db.prepare("DELETE FROM household_memberships WHERE household_id = ? AND user_id = ?")
      .run(householdId, userId);
    // Same reason as `removeMember`: a voluntary departure must not leave the
    // survivor looking at rows that still name the person who left.
    clearCarriesForMember(db, householdId, userId);
    revokeSessionsFor(db, userId);
    return true;
  });
}

export function deleteHousehold(db: Database, userId: string, householdId: string) {
  const row = requireOwner(db, householdId, userId);
  return transaction(db, () => {
    recordDeletionEvent(db, {
      householdId,
      householdName: row.household_name,
      actorUserId: userId,
      reason: "deleted",
    });
    // Deleting the household cascades its memberships but not the members'
    // sessions. Without this, a partner's cookie still authenticates after
    // their household has gone — a live credential for a destructive event.
    db.prepare(`UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?)
      WHERE user_id IN (SELECT user_id FROM household_memberships WHERE household_id = ?)`)
      .run(new Date().toISOString(), householdId);
    db.prepare("DELETE FROM households WHERE id = ?").run(householdId);
    return true;
  });
}

/** What a signed-in account is allowed to choose when deleting itself. */
export function accountDeletionRequirements(db: Database, userId: string) {
  const rows = db.prepare(
    "SELECT household_id, role, household_name FROM household_memberships WHERE user_id = ?",
  ).all(userId) as Array<{ household_id: string; role: string; household_name: string }>;
  const owned = rows.filter((row) => row.role === "owner");
  const soleOwner = owned.filter(
    (row) => countHouseholdMembers(db, row.household_id) === 1,
  );
  return {
    ownedHouseholds: owned.map((row) => ({
      householdId: row.household_id,
      householdName: row.household_name,
      isSoleMember: countHouseholdMembers(db, row.household_id) === 1,
    })),
    canDelete: owned.length === 0,
    reason: owned.length === 0 ? null : soleOwner.length > 0
      ? "sole_owner"
      : "transfer_or_delete_household",
  } as const;
}

/** Leaving or being removed must not leave a live session behind. */
function revokeSessionsFor(db: Database, userId: string) {
  db.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?")
    .run(new Date().toISOString(), userId);
}

export function findMembershipForUser(db: Database, userId: string) {
  const row = db.prepare(
    "SELECT household_id FROM household_memberships WHERE user_id = ? ORDER BY created_at LIMIT 1",
  ).get(userId) as { household_id: string } | undefined;
  return row?.household_id ?? null;
}

export function requireSingleHouseholdMembership(db: Database, userId: string) {
  const householdId = findMembershipForUser(db, userId);
  assert(householdId, 404, "household_not_found", "This account is not in a household");
  return householdId;
}

/**
 * Change how the caller appears inside one household.
 *
 * Per-membership by design: the name and colour live on the membership row,
 * not on the user, so a household rename of oneself never leaks anywhere
 * else. Both members may do this at any time; it rewrites no history rows.
 */
export function updateMembershipProfile(
  db: Database,
  userId: string,
  householdId: string,
  displayName: unknown,
  color: unknown,
) {
  const member = requireMember(db, householdId, userId);
  const identity = requireIdentity(displayName, color);
  db.prepare(
    "UPDATE household_memberships SET display_name = ?, color = ?, updated_at = ? WHERE household_id = ? AND user_id = ?",
  ).run(identity.displayName, identity.color, new Date().toISOString(), householdId, userId);
  return { ...member, display_name: identity.displayName, color: identity.color };
}

/**
 * Rename the household itself. Owner-only: the name is shared, so one member
 * cannot rename it for both. Short, trimmed, never blank.
 */
export function renameHousehold(db: Database, userId: string, householdId: string, nameInput: unknown) {
  requireOwner(db, householdId, userId);
  assert(
    typeof nameInput === "string" && nameInput.trim().length >= 1 && nameInput.trim().length <= 60,
    400,
    "invalid_household_name",
    "Household name must be between 1 and 60 characters",
  );
  const name = nameInput.trim();
  db.prepare("UPDATE households SET name = ? WHERE id = ?").run(name, householdId);
  recordEvent(db, householdId, "household_renamed", userId, userId);
  return { householdId, householdName: name };
}

export { countMembershipsForUser, BackendError };
