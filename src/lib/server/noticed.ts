import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Database } from "./db";
import { transaction } from "./db";
import { assert, BackendError } from "./errors";

const COLOR = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOUSEHOLD_MAX_MEMBERS = 2;

type MembershipRow = {
  household_id: string;
  household_name: string;
  user_id: string;
  role: "owner" | "member";
  display_name: string;
  color: string;
  created_at: string;
  updated_at: string;
};

type ItemRow = {
  id: string;
  household_id: string;
  text: string;
  noticed_by: string;
  noticed_by_color: string;
  created_by: string | null;
  client_nonce: string | null;
  created_at: string;
  resolved: number;
  resolved_by: string | null;
  resolved_by_user_id: string | null;
  resolved_at: string | null;
};

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeHashEqual(actual: string, expected: string): boolean {
  const left = Buffer.from(actual, "hex");
  const right = Buffer.from(expected, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

function validateIdentity(displayName: unknown, color: unknown) {
  assert(typeof displayName === "string" && displayName.trim().length >= 1 && displayName.trim().length <= 30,
    400, "invalid_display_name", "Display name must be between 1 and 30 characters");
  assert(typeof color === "string" && COLOR.test(color), 400, "invalid_color", "Color must be a six-digit hex color");
  return { displayName: displayName.trim(), color };
}

function validatePassword(passwordInput: unknown): string {
  assert(typeof passwordInput === "string" && passwordInput.length >= 10 && passwordInput.length <= 128,
    400, "invalid_password", "Password must be between 10 and 128 characters");
  return passwordInput;
}

function recordEvent(
  db: Database,
  householdId: string,
  action: string,
  actorUserId: string | null,
  targetUserId: string | null = null,
  detail: Record<string, string> = {},
) {
  const encoded = JSON.stringify(detail);
  assert(Buffer.byteLength(encoded) <= 512, 400, "audit_detail_too_large", "Audit detail is too large");
  db.prepare(`INSERT INTO household_audit_events
    (id, household_id, actor_user_id, action, target_user_id, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), householdId, actorUserId, action, targetUserId, encoded, new Date().toISOString());
}

function membership(db: Database, householdId: string, userId: string): MembershipRow | undefined {
  return db.prepare(`SELECT m.*, h.name AS household_name
    FROM household_memberships m JOIN households h ON h.id = m.household_id
    WHERE m.household_id = ? AND m.user_id = ?`)
    .get(householdId, userId) as MembershipRow | undefined;
}

function requireMember(db: Database, householdId: string, userId: string): MembershipRow {
  const row = membership(db, householdId, userId);
  assert(row, 404, "household_not_found", "Household not found");
  return row;
}

function requireOwner(db: Database, householdId: string, userId: string): MembershipRow {
  const row = requireMember(db, householdId, userId);
  assert(row.role === "owner", 403, "owner_required", "Only the household owner can do that");
  return row;
}

function membershipCountForUser(db: Database, userId: string): number {
  const row = db.prepare("SELECT COUNT(*) AS count FROM household_memberships WHERE user_id = ?")
    .get(userId) as { count: number };
  return Number(row.count);
}

function householdMemberCount(db: Database, householdId: string): number {
  const row = db.prepare("SELECT COUNT(*) AS count FROM household_memberships WHERE household_id = ?")
    .get(householdId) as { count: number };
  return Number(row.count);
}

function requireAvailableHouseholdSlot(db: Database, userId: string, householdId?: string) {
  if (householdId && membership(db, householdId, userId)) return;
  assert(
    membershipCountForUser(db, userId) === 0,
    409,
    "household_membership_exists",
    "Noticed supports one household per account; leave your current household before joining another",
  );
  if (householdId) {
    assert(
      householdMemberCount(db, householdId) < HOUSEHOLD_MAX_MEMBERS,
      409,
      "household_full",
      "Noticed households are designed for two people",
    );
  }
}

export async function registerUser(db: Database, emailInput: unknown, passwordInput: unknown) {
  assert(typeof emailInput === "string" && EMAIL.test(emailInput.trim()) && emailInput.length <= 254,
    400, "invalid_email", "Enter a valid email address");
  const password = validatePassword(passwordInput);
  const email = emailInput.trim().toLowerCase();
  const user = { id: randomUUID(), email, created_at: new Date().toISOString() };
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    db.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(user.id, email, passwordHash, user.created_at);
  } catch (error) {
    if (String(error).includes("UNIQUE constraint failed")) {
      throw new BackendError(409, "email_taken", "An account with this email already exists");
    }
    throw error;
  }
  return user;
}

export async function verifyPassword(db: Database, emailInput: unknown, passwordInput: unknown) {
  assert(typeof emailInput === "string" && typeof passwordInput === "string",
    400, "invalid_credentials", "Email and password are required");
  const user = db.prepare("SELECT id, email, password_hash, created_at FROM users WHERE email = ?")
    .get(emailInput.trim().toLowerCase()) as
      | { id: string; email: string; password_hash: string; created_at: string }
      | undefined;
  if (!user || !(await bcrypt.compare(passwordInput, user.password_hash))) {
    throw new BackendError(401, "invalid_credentials", "Email or password is incorrect");
  }
  return { id: user.id, email: user.email, created_at: user.created_at };
}

export async function resetPassword(db: Database, tokenInput: unknown, passwordInput: unknown) {
  assert(typeof tokenInput === "string" && /^[a-f0-9]{64}$/i.test(tokenInput),
    400, "invalid_reset_token", "That password reset link is invalid or expired");
  const password = validatePassword(passwordInput);
  const now = new Date().toISOString();
  const row = db.prepare(`SELECT id, user_id FROM password_reset_tokens
    WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`)
    .get(sha256(tokenInput), now) as { id: string; user_id: string } | undefined;
  assert(row, 400, "invalid_reset_token", "That password reset link is invalid or expired");

  const passwordHash = await bcrypt.hash(password, 12);
  transaction(db, () => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, row.user_id);
    const consumed = db.prepare(`UPDATE password_reset_tokens SET used_at = ?
      WHERE id = ? AND used_at IS NULL`).run(now, row.id);
    assert(consumed.changes === 1, 409, "reset_token_consumed", "That password reset link has already been used");
    db.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?")
      .run(now, row.user_id);
  });
  return true;
}

export function createSession(db: Database, userId: string, days = 30) {
  const id = randomUUID();
  const secret = randomBytes(32).toString("base64url");
  const now = new Date();
  // Authentication rejects expired/revoked rows regardless; this bounded
  // cleanup simply prevents a long-running self-host from accumulating them.
  db.prepare(`DELETE FROM sessions
    WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)`)
    .run(
      now.toISOString(),
      new Date(now.getTime() - 7 * 86_400_000).toISOString(),
    );
  const expiresAt = new Date(now.getTime() + days * 86_400_000);
  db.prepare(`INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)`)
    .run(id, userId, sha256(secret), expiresAt.toISOString(), now.toISOString());
  return { token: `${id}.${secret}`, expiresAt };
}

export function authenticateSession(db: Database, token: string | undefined) {
  if (!token) return null;
  const separator = token.indexOf(".");
  if (separator < 1) return null;
  const id = token.slice(0, separator);
  const secret = token.slice(separator + 1);
  const row = db.prepare(`SELECT s.token_hash, s.expires_at, s.revoked_at, u.id, u.email, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
    .get(id) as
      | { token_hash: string; expires_at: string; revoked_at: string | null; id: string; email: string; created_at: string }
      | undefined;
  if (!row || row.revoked_at || row.expires_at <= new Date().toISOString()) return null;
  if (!safeHashEqual(sha256(secret), row.token_hash)) return null;
  return { id: row.id, email: row.email, created_at: row.created_at, sessionId: id };
}

export function revokeSession(db: Database, sessionId: string | undefined) {
  if (sessionId) db.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
    .run(new Date().toISOString(), sessionId);
}

export function listMemberships(db: Database, userId: string, preferredHouseholdId?: string | null) {
  const rows = db.prepare(`SELECT m.*, h.name AS household_name
    FROM household_memberships m JOIN households h ON h.id = m.household_id
    WHERE m.user_id = ? ${preferredHouseholdId ? "AND m.household_id = ?" : ""}
    ORDER BY m.created_at LIMIT 1`)
    .all(...(preferredHouseholdId ? [userId, preferredHouseholdId] : [userId])) as MembershipRow[];
  return rows;
}

export function listHouseholdMembers(db: Database, userId: string, householdId: string) {
  requireMember(db, householdId, userId);
  return db.prepare(`SELECT user_id, role, display_name, color, created_at, updated_at
    FROM household_memberships WHERE household_id = ?
    ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, created_at`)
    .all(householdId);
}

export function createHousehold(db: Database, userId: string, displayName: unknown, color: unknown) {
  const identity = validateIdentity(displayName, color);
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
    return { householdId, householdName: "Our household", role: "owner" as const };
  });
}

export function createInvitation(db: Database, userId: string, householdId: string) {
  requireOwner(db, householdId, userId);
  assert(
    householdMemberCount(db, householdId) < HOUSEHOLD_MAX_MEMBERS,
    409,
    "household_full",
    "This two-person household already has both members",
  );
  const now = new Date();
  const active = db.prepare(`SELECT COUNT(*) AS count FROM household_invitations
    WHERE household_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?`)
    .get(householdId, now.toISOString()) as { count: number };
  assert(Number(active.count) < 5, 429, "invitation_limit", "Invitation limit reached: revoke an active invitation first");
  const recent = db.prepare(`SELECT 1 FROM household_invitations
    WHERE household_id = ? AND created_at > ? LIMIT 1`)
    .get(householdId, new Date(now.getTime() - 60_000).toISOString());
  assert(!recent, 429, "invitation_cooldown", "Please wait before creating another invitation");
  const id = randomUUID();
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  transaction(db, () => {
    db.prepare(`INSERT INTO household_invitations
      (id, household_id, invited_by, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, householdId, userId, sha256(token), expiresAt, now.toISOString());
    recordEvent(db, householdId, "invite_created", userId, null, { invitation_id: id });
  });
  return { invitationId: id, token, expiresAt };
}

export function listInvitations(db: Database, userId: string, householdId: string) {
  requireOwner(db, householdId, userId);
  return db.prepare(`SELECT id AS invitation_id, created_at, expires_at, accepted_at, revoked_at
    FROM household_invitations WHERE household_id = ? ORDER BY created_at DESC`)
    .all(householdId);
}

export function revokeInvitation(db: Database, userId: string, householdId: string, invitationId: string) {
  requireOwner(db, householdId, userId);
  const result = db.prepare(`UPDATE household_invitations SET revoked_at = ?
    WHERE id = ? AND household_id = ? AND accepted_at IS NULL AND revoked_at IS NULL`)
    .run(new Date().toISOString(), invitationId, householdId);
  if (result.changes) recordEvent(db, householdId, "invite_revoked", userId, null, { invitation_id: invitationId });
  return result.changes === 1;
}

export function acceptInvitation(db: Database, userId: string, token: unknown, displayName: unknown, color: unknown) {
  assert(typeof token === "string" && /^[a-f0-9]{64}$/i.test(token), 400, "invalid_invitation", "That invitation is no longer valid");
  const identity = validateIdentity(displayName, color);
  return transaction(db, () => {
    const now = new Date().toISOString();
    const invitation = db.prepare(`SELECT i.*, h.name AS household_name
      FROM household_invitations i JOIN households h ON h.id = i.household_id
      WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`)
      .get(sha256(token), now) as { id: string; household_id: string; household_name: string } | undefined;
    assert(invitation, 400, "invalid_invitation", "That invitation is no longer valid");
    const existing = membership(db, invitation.household_id, userId);
    if (!existing) {
      requireAvailableHouseholdSlot(db, userId, invitation.household_id);
      db.prepare(`INSERT INTO household_memberships
        (household_id, user_id, role, display_name, color, created_at, updated_at)
        VALUES (?, ?, 'member', ?, ?, ?, ?)`)
        .run(invitation.household_id, userId, identity.displayName, identity.color, now, now);
      recordEvent(db, invitation.household_id, "member_joined", userId, userId, { invitation_id: invitation.id });
    }
    const consumed = db.prepare(`UPDATE household_invitations SET accepted_at = ?, accepted_by = ?
      WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`).run(now, userId, invitation.id);
    assert(consumed.changes === 1, 409, "invitation_consumed", "That invitation has already been used");
    recordEvent(db, invitation.household_id, "invite_accepted", userId, userId, { invitation_id: invitation.id });
    return { householdId: invitation.household_id, householdName: invitation.household_name, role: existing?.role ?? "member" };
  });
}

export function claimLegacyHousehold(db: Database, userId: string, legacyCode: unknown, displayName: unknown, color: unknown) {
  assert(typeof legacyCode === "string" && legacyCode.trim(), 400, "invalid_legacy_code", "Legacy code is required");
  const identity = validateIdentity(displayName, color);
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
    return { householdId: household.id, householdName: household.name, role: "owner" as const };
  });
}

function serializeItem(row: ItemRow) {
  return { ...row, resolved: row.resolved === 1 };
}

export function listItems(db: Database, userId: string, householdId: string) {
  requireMember(db, householdId, userId);
  return (db.prepare("SELECT * FROM items WHERE household_id = ? ORDER BY created_at DESC, id DESC")
    .all(householdId) as ItemRow[]).map(serializeItem);
}

export function createItem(db: Database, userId: string, householdId: string, textInput: unknown, nonce: unknown) {
  const member = requireMember(db, householdId, userId);
  assert(typeof textInput === "string" && textInput.trim().length >= 1 && textInput.trim().length <= 280,
    400, "invalid_item", "Item text must be between 1 and 280 characters");
  assert(nonce === null || nonce === undefined || (typeof nonce === "string" && nonce.length <= 100),
    400, "invalid_nonce", "Client nonce is invalid");
  if (typeof nonce === "string") {
    const existing = db.prepare("SELECT * FROM items WHERE created_by = ? AND client_nonce = ?")
      .get(userId, nonce) as ItemRow | undefined;
    if (existing) {
      assert(existing.household_id === householdId, 409, "nonce_mismatch", "Retry did not match the original item");
      return serializeItem(existing);
    }
  }
  const recent = db.prepare("SELECT COUNT(*) AS count FROM items WHERE created_by = ? AND created_at > ?")
    .get(userId, new Date(Date.now() - 60_000).toISOString()) as { count: number };
  assert(Number(recent.count) < 30, 429, "rate_limited", "Rate limit exceeded: too many items created");
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO items
    (id, household_id, text, noticed_by, noticed_by_color, created_by, client_nonce, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, householdId, textInput.trim(), member.display_name, member.color, userId, nonce ?? null, now);
  return serializeItem(db.prepare("SELECT * FROM items WHERE id = ?").get(id) as ItemRow);
}

export function setItemResolved(db: Database, userId: string, itemId: string, resolvedInput: unknown) {
  assert(typeof resolvedInput === "boolean", 400, "invalid_resolved", "Resolved must be a boolean");
  const item = db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow | undefined;
  assert(item, 404, "item_not_found", "Item not found");
  const member = requireMember(db, item.household_id, userId);
  db.prepare(`UPDATE items SET resolved = ?, resolved_by = ?, resolved_by_user_id = ?, resolved_at = ? WHERE id = ?`)
    .run(resolvedInput ? 1 : 0, resolvedInput ? member.display_name : null,
      resolvedInput ? userId : null, resolvedInput ? new Date().toISOString() : null, itemId);
  return serializeItem(db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow);
}

function activeStudyConsentCount(db: Database, householdId: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM study_consents
    WHERE household_id = ? AND withdrawn_at IS NULL`).get(householdId) as { count: number };
  return Number(row.count);
}

function existingStudyAssignment(db: Database, householdId: string) {
  return db.prepare("SELECT * FROM study_household_assignments WHERE household_id = ?")
    .get(householdId) as Record<string, string> | undefined;
}

function ensureStudyAssignment(db: Database, householdId: string) {
  const existing = existingStudyAssignment(db, householdId);
  if (existing) return existing;
  const row = {
    household_study_id: randomUUID(), household_id: householdId,
    arm: randomBytes(1)[0]! < 128 ? "insight" : "control",
    assigned_at: new Date().toISOString(), study_version: "noticed-review-v4",
  };
  try {
    db.prepare(`INSERT INTO study_household_assignments
      (household_study_id, household_id, arm, assigned_at, study_version) VALUES (?, ?, ?, ?, ?)`)
      .run(row.household_study_id, row.household_id, row.arm, row.assigned_at, row.study_version);
    return row;
  } catch (error) {
    if (!String(error).includes("UNIQUE constraint failed")) throw error;
    return existingStudyAssignment(db, householdId)!;
  }
}

export function getStudyStatus(db: Database, userId: string, householdId: string) {
  requireMember(db, householdId, userId);
  const members = householdMemberCount(db, householdId);
  const consented = activeStudyConsentCount(db, householdId);
  const active = members === HOUSEHOLD_MAX_MEMBERS && consented === members;
  const self = db.prepare(`SELECT withdrawn_at FROM study_consents
    WHERE household_id = ? AND user_id = ?`).get(householdId, userId) as
      | { withdrawn_at: string | null }
      | undefined;
  const assignment = active ? existingStudyAssignment(db, householdId) : undefined;
  return {
    active,
    awaitingPartner: Boolean(self && !self.withdrawn_at && !active),
    memberCount: members,
    consentedCount: consented,
    assignment: assignment ?? null,
  };
}

export function setStudyConsent(
  db: Database,
  userId: string,
  householdId: string,
  consent: boolean,
) {
  requireMember(db, householdId, userId);
  const now = new Date().toISOString();
  if (consent) {
    db.prepare(`INSERT INTO study_consents
      (household_id, user_id, consented_at, withdrawn_at)
      VALUES (?, ?, ?, NULL)
      ON CONFLICT(household_id, user_id) DO UPDATE SET
        consented_at = excluded.consented_at,
        withdrawn_at = NULL`)
      .run(householdId, userId, now);
  } else {
    db.prepare(`UPDATE study_consents SET withdrawn_at = ?
      WHERE household_id = ? AND user_id = ? AND withdrawn_at IS NULL`)
      .run(now, householdId, userId);
  }

  const members = householdMemberCount(db, householdId);
  const consented = activeStudyConsentCount(db, householdId);
  if (consent && members === HOUSEHOLD_MAX_MEMBERS && consented === members) {
    ensureStudyAssignment(db, householdId);
  }
  return getStudyStatus(db, userId, householdId);
}

export function enrollStudy(db: Database, userId: string, householdId: string) {
  const status = getStudyStatus(db, userId, householdId);
  assert(status.active, 409, "study_consent_incomplete",
    "Both household members must opt in before research mode starts");
  return status.assignment ?? ensureStudyAssignment(db, householdId);
}

export function removeMember(db: Database, ownerId: string, householdId: string, targetUserId: string) {
  requireOwner(db, householdId, ownerId);
  db.prepare("DELETE FROM study_consents WHERE household_id = ? AND user_id = ?")
    .run(householdId, targetUserId);
  const result = db.prepare("DELETE FROM household_memberships WHERE household_id = ? AND user_id = ? AND role = 'member'")
    .run(householdId, targetUserId);
  if (result.changes) recordEvent(db, householdId, "member_removed", ownerId, targetUserId);
  return result.changes === 1;
}

export function transferOwnership(db: Database, ownerId: string, householdId: string, targetUserId: string) {
  requireOwner(db, householdId, ownerId);
  const target = membership(db, householdId, targetUserId);
  assert(target?.role === "member", 400, "invalid_new_owner", "Ownership transfer requires an existing member");
  transaction(db, () => {
    db.prepare("UPDATE household_memberships SET role = 'member', updated_at = ? WHERE household_id = ? AND user_id = ?")
      .run(new Date().toISOString(), householdId, ownerId);
    db.prepare("UPDATE household_memberships SET role = 'owner', updated_at = ? WHERE household_id = ? AND user_id = ?")
      .run(new Date().toISOString(), householdId, targetUserId);
    recordEvent(db, householdId, "ownership_transferred", ownerId, targetUserId);
  });
  return true;
}

export function leaveHousehold(db: Database, userId: string, householdId: string) {
  const row = requireMember(db, householdId, userId);
  if (row.role === "owner") {
    const count = db.prepare("SELECT COUNT(*) AS count FROM household_memberships WHERE household_id = ?")
      .get(householdId) as { count: number };
    assert(Number(count.count) === 1, 409, "transfer_required", "Transfer ownership or delete the household before leaving");
    db.prepare("DELETE FROM households WHERE id = ?").run(householdId);
    return true;
  }
  recordEvent(db, householdId, "member_removed", userId, userId, { how: "left" });
  db.prepare("DELETE FROM study_consents WHERE household_id = ? AND user_id = ?").run(householdId, userId);
  db.prepare("DELETE FROM household_memberships WHERE household_id = ? AND user_id = ?").run(householdId, userId);
  return true;
}

export function deleteHousehold(db: Database, userId: string, householdId: string) {
  requireOwner(db, householdId, userId);
  db.prepare("DELETE FROM households WHERE id = ?").run(householdId);
  return true;
}

export function listAuditEvents(db: Database, userId: string, householdId: string) {
  requireOwner(db, householdId, userId);
  return (db.prepare("SELECT * FROM household_audit_events WHERE household_id = ? ORDER BY created_at DESC")
    .all(householdId) as Array<{ action: string; detail: string } & Record<string, unknown>>)
    .map((row) => ({ ...row, detail: JSON.parse(row.detail) as Record<string, string> }));
}
