import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Database } from "./db";
import { transaction } from "./db";
import { assert, BackendError } from "./errors";

const COLOR = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function validateIdentity(displayName: unknown, color: unknown) {
  assert(typeof displayName === "string" && displayName.trim().length >= 1 && displayName.trim().length <= 30,
    400, "invalid_display_name", "Display name must be between 1 and 30 characters");
  assert(typeof color === "string" && COLOR.test(color), 400, "invalid_color", "Color must be a six-digit hex color");
  return { displayName: displayName.trim(), color };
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

export async function registerUser(db: Database, emailInput: unknown, passwordInput: unknown) {
  assert(typeof emailInput === "string" && EMAIL.test(emailInput.trim()) && emailInput.length <= 254,
    400, "invalid_email", "Enter a valid email address");
  assert(typeof passwordInput === "string" && passwordInput.length >= 10 && passwordInput.length <= 128,
    400, "invalid_password", "Password must be between 10 and 128 characters");
  const email = emailInput.trim().toLowerCase();
  const user = { id: randomUUID(), email, created_at: new Date().toISOString() };
  const passwordHash = await bcrypt.hash(passwordInput, 12);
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

/**
 * Stored in `password_hash` for an account that only ever signed in with
 * Google. It is not a bcrypt hash, so it can never match any password.
 * `password_hash` is NOT NULL and cannot be relaxed in place — see
 * backend/migrations/002_google_signin.sql for why a table rebuild would be
 * unsafe here.
 */
export const NO_PASSWORD = "!google-only-no-password";

export async function verifyPassword(db: Database, emailInput: unknown, passwordInput: unknown) {
  assert(typeof emailInput === "string" && typeof passwordInput === "string",
    400, "invalid_credentials", "Email and password are required");
  const user = db.prepare("SELECT id, email, password_hash, created_at FROM users WHERE email = ?")
    .get(emailInput.trim().toLowerCase()) as
      | { id: string; email: string; password_hash: string; created_at: string }
      | undefined;
  // A Google-only account has no password to check. bcrypt.compare would
  // already return false for the sentinel, but refusing it explicitly means
  // the guarantee does not rest on a library's handling of a malformed hash.
  const noPassword = !user || user.password_hash === NO_PASSWORD;
  if (noPassword || !(await bcrypt.compare(passwordInput, user.password_hash))) {
    throw new BackendError(401, "invalid_credentials", "Email or password is incorrect");
  }
  return { id: user.id, email: user.email, created_at: user.created_at };
}

export type GoogleProfile = {
  sub: string;
  email: string;
  name?: string | null;
  image?: string | null;
};

/**
 * Resolves the app user behind a verified Google profile, creating or linking
 * one as needed. Runs in a transaction so two concurrent first sign-ins cannot
 * both insert the same email.
 *
 * Matching is by `google_sub` first — it survives the user changing the
 * address on their Google account — then by email, which is what links Google
 * onto an existing password account instead of stranding that person's
 * households behind a second, empty account. Email is only trusted as a link
 * key because the caller has already checked Google marked it verified.
 */
export function upsertGoogleUser(db: Database, profile: GoogleProfile) {
  const email = profile.email.trim().toLowerCase();
  return transaction(db, () => {
    const bySub = db
      .prepare("SELECT id, email, created_at FROM users WHERE google_sub = ?")
      .get(profile.sub) as { id: string; email: string; created_at: string } | undefined;
    if (bySub) {
      db.prepare("UPDATE users SET name = COALESCE(?, name), image = COALESCE(?, image) WHERE id = ?")
        .run(profile.name ?? null, profile.image ?? null, bySub.id);
      return bySub;
    }

    const byEmail = db
      .prepare("SELECT id, email, created_at FROM users WHERE email = ?")
      .get(email) as { id: string; email: string; created_at: string } | undefined;
    if (byEmail) {
      db.prepare(
        "UPDATE users SET google_sub = ?, name = COALESCE(?, name), image = COALESCE(?, image) WHERE id = ?",
      ).run(profile.sub, profile.name ?? null, profile.image ?? null, byEmail.id);
      return byEmail;
    }

    const user = { id: randomUUID(), email, created_at: new Date().toISOString() };
    db.prepare(
      `INSERT INTO users (id, email, password_hash, google_sub, name, image, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      user.id,
      email,
      NO_PASSWORD,
      profile.sub,
      profile.name ?? null,
      profile.image ?? null,
      user.created_at,
    );
    return user;
  });
}

/** The user row behind an id, or null when the account is gone. */
export function findUserById(db: Database, id: string) {
  return (db.prepare("SELECT id, email, created_at FROM users WHERE id = ?").get(id) as
    | { id: string; email: string; created_at: string }
    | undefined) ?? null;
}

export function listMemberships(db: Database, userId: string, preferredHouseholdId?: string | null) {
  const rows = db.prepare(`SELECT m.*, h.name AS household_name
    FROM household_memberships m JOIN households h ON h.id = m.household_id
    WHERE m.user_id = ? ${preferredHouseholdId ? "AND m.household_id = ?" : ""}
    ORDER BY m.created_at LIMIT 1`)
    .all(...(preferredHouseholdId ? [userId, preferredHouseholdId] : [userId])) as MembershipRow[];
  return rows;
}

export function createHousehold(db: Database, userId: string, displayName: unknown, color: unknown) {
  const identity = validateIdentity(displayName, color);
  const householdId = randomUUID();
  const now = new Date().toISOString();
  return transaction(db, () => {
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

export function enrollStudy(db: Database, userId: string, householdId: string) {
  requireMember(db, householdId, userId);
  const existing = db.prepare("SELECT * FROM study_household_assignments WHERE household_id = ?")
    .get(householdId) as Record<string, string> | undefined;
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
    return db.prepare("SELECT * FROM study_household_assignments WHERE household_id = ?").get(householdId);
  }
}

export function removeMember(db: Database, ownerId: string, householdId: string, targetUserId: string) {
  requireOwner(db, householdId, ownerId);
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
