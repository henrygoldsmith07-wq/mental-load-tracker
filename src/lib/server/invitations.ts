import { randomBytes, randomUUID } from "node:crypto";
import type { Database } from "./db";
import { transaction } from "./db";
import { assert } from "./errors";
import { recordEvent } from "./audit";
import { recordProductSignal } from "./signals";
import {
  HOUSEHOLD_MAX_MEMBERS,
  countHouseholdMembers,
  membershipRow,
  requireAvailableHouseholdSlot,
  requireOwner,
} from "./membership";
import { sha256 } from "./auth";
import { requireIdentity } from "./validation";

/**
 * Owner-issued, one-time, seven-day household invitations.
 *
 * The token is random 32 bytes, returned exactly once, and stored only as a
 * SHA-256 digest. The client keeps it in a URL fragment so it never reaches a
 * server access log or a Referer header.
 */

export const INVITATION_TTL_MS = 7 * 86_400_000;
/** Bounds on concurrent live invitations, so a leaked owner session cannot spam. */
const MAX_ACTIVE_INVITATIONS = 5;
/** Minimum gap between invitations, to blunt a scripted re-issue loop. */
const INVITATION_COOLDOWN_MS = 60_000;

export function createInvitation(db: Database, userId: string, householdId: string) {
  requireOwner(db, householdId, userId);
  assert(
    countHouseholdMembers(db, householdId) < HOUSEHOLD_MAX_MEMBERS,
    409,
    "household_full",
    "This two-person household already has both members",
  );

  const now = new Date();
  const active = db.prepare(`SELECT COUNT(*) AS count FROM household_invitations
    WHERE household_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?`)
    .get(householdId, now.toISOString()) as { count: number };
  assert(
    Number(active.count) < MAX_ACTIVE_INVITATIONS,
    429,
    "invitation_limit",
    "Invitation limit reached: revoke an active invitation first",
  );
  const recent = db.prepare(`SELECT 1 FROM household_invitations
    WHERE household_id = ? AND created_at > ? LIMIT 1`)
    .get(householdId, new Date(now.getTime() - INVITATION_COOLDOWN_MS).toISOString());
  assert(!recent, 429, "invitation_cooldown", "Please wait before creating another invitation");

  const id = randomUUID();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS).toISOString();
  transaction(db, () => {
    db.prepare(`INSERT INTO household_invitations
      (id, household_id, invited_by, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, householdId, userId, sha256(token), expiresAt, now.toISOString());
    recordEvent(db, householdId, "invite_created", userId, null, { invitation_id: id });
    recordProductSignal(db, { householdId, name: "partner_invited", userId });
  });
  return { invitationId: id, token, expiresAt };
}

export function listInvitations(db: Database, userId: string, householdId: string) {
  requireOwner(db, householdId, userId);
  return db.prepare(`SELECT id AS invitation_id, created_at, expires_at, accepted_at, revoked_at
    FROM household_invitations WHERE household_id = ? ORDER BY created_at DESC`)
    .all(householdId);
}

export function revokeInvitation(
  db: Database,
  userId: string,
  householdId: string,
  invitationId: string,
) {
  requireOwner(db, householdId, userId);
  const result = db.prepare(`UPDATE household_invitations SET revoked_at = ?
    WHERE id = ? AND household_id = ? AND accepted_at IS NULL AND revoked_at IS NULL`)
    .run(new Date().toISOString(), invitationId, householdId);
  if (result.changes) {
    recordEvent(db, householdId, "invite_revoked", userId, null, { invitation_id: invitationId });
  }
  return result.changes === 1;
}

/**
 * Redeem an invitation. The lookup and the consumption happen in one
 * transaction so two concurrent accepts cannot both succeed, and a revoked or
 * expired token fails exactly like an unknown one.
 */
export function acceptInvitation(
  db: Database,
  userId: string,
  token: unknown,
  displayName: unknown,
  color: unknown,
) {
  assert(
    typeof token === "string" && /^[a-f0-9]{64}$/i.test(token),
    400,
    "invalid_invitation",
    "That invitation is no longer valid",
  );
  const identity = requireIdentity(displayName, color);
  return transaction(db, () => {
    const now = new Date().toISOString();
    const invitation = db.prepare(`SELECT i.*, h.name AS household_name
      FROM household_invitations i JOIN households h ON h.id = i.household_id
      WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`)
      .get(sha256(token), now) as
      | { id: string; household_id: string; household_name: string }
      | undefined;
    assert(invitation, 400, "invalid_invitation", "That invitation is no longer valid");

    const existing = membershipRow(db, invitation.household_id, userId);
    if (!existing) {
      requireAvailableHouseholdSlot(db, userId, invitation.household_id);
      db.prepare(`INSERT INTO household_memberships
        (household_id, user_id, role, display_name, color, created_at, updated_at)
        VALUES (?, ?, 'member', ?, ?, ?, ?)`)
        .run(invitation.household_id, userId, identity.displayName, identity.color, now, now);
      recordEvent(db, invitation.household_id, "member_joined", userId, userId, {
        invitation_id: invitation.id,
      });
      recordProductSignal(db, {
        householdId: invitation.household_id,
        name: "partner_joined",
        userId,
      });
    }
    const consumed = db.prepare(`UPDATE household_invitations SET accepted_at = ?, accepted_by = ?
      WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`)
      .run(now, userId, invitation.id);
    assert(consumed.changes === 1, 409, "invitation_consumed", "That invitation has already been used");
    recordEvent(db, invitation.household_id, "invite_accepted", userId, userId, {
      invitation_id: invitation.id,
    });
    return {
      householdId: invitation.household_id,
      householdName: invitation.household_name,
      role: existing?.role ?? ("member" as const),
    };
  });
}
