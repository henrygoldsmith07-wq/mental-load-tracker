import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Database } from "./db";
import { transaction } from "./db";
import { BackendError, assert } from "./errors";
import { recordDeletionEvent, recordEvent } from "./audit";
import { requireOwner } from "./membership";
import { requireEmail, requirePassword } from "./validation";

/**
 * Accounts, credentials and sessions.
 *
 * Passwords are bcrypt hashes; session secrets are random 32-byte values whose
 * SHA-256 digest is the only thing stored, so a database copy does not hand an
 * attacker a usable session. Sessions are looked up by id and compared in
 * constant time.
 *
 * Password recovery is deliberately NOT implemented here. It needs an email
 * provider this repository does not have, and inventing a fake flow would be
 * worse than admitting the gap. What is in place is the seam: `recovery.ts`
 * defines the request/confirm model and refuses to issue anything until an
 * operator configures a real transport.
 */

const BCRYPT_COST = 12;
export const SESSION_DAYS = 30;

export type PublicUser = { id: string; email: string; created_at: string };
type UserRow = PublicUser & { password_hash: string };

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeHashEqual(actual: string, expected: string): boolean {
  const left = Buffer.from(actual, "hex");
  const right = Buffer.from(expected, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * A bcrypt hash of a value nobody will ever submit, compared against when the
 * email is unknown. Without it, a missing account answers measurably faster
 * than a wrong password, which turns sign-in into an account-enumeration
 * oracle.
 */
const DECOY_HASH = bcrypt.hashSync("noticed-timing-equaliser", BCRYPT_COST);

/** One hash at the shared bcrypt cost, for the register/change/recovery paths. */
export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function registerUser(
  db: Database,
  emailInput: unknown,
  passwordInput: unknown,
) {
  const email = requireEmail(emailInput);
  const password = requirePassword(passwordInput);
  const user = { id: randomUUID(), email, created_at: new Date().toISOString() };
  const passwordHash = await hashPassword(password);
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

export async function verifyPassword(
  db: Database,
  emailInput: unknown,
  passwordInput: unknown,
) {
  assert(
    typeof emailInput === "string" && typeof passwordInput === "string",
    400,
    "invalid_credentials",
    "Email and password are required",
  );
  const user = db.prepare(
    "SELECT id, email, password_hash, created_at FROM users WHERE email = ?",
  ).get(emailInput.trim().toLowerCase()) as UserRow | undefined;

  const hash = user?.password_hash ?? DECOY_HASH;
  const matches = await bcrypt.compare(passwordInput, hash);
  if (!user || !matches) {
    throw new BackendError(401, "invalid_credentials", "Email or password is incorrect");
  }
  return { id: user.id, email: user.email, created_at: user.created_at } satisfies PublicUser;
}

export function createSession(db: Database, userId: string, days = SESSION_DAYS) {
  const id = randomUUID();
  const secret = randomBytes(32).toString("base64url");
  const now = new Date();
  // Authentication rejects expired/revoked rows regardless; this bounded
  // cleanup just stops a long-running self-host accumulating them.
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
  const row = db.prepare(`SELECT s.token_hash, s.expires_at, s.revoked_at,
      u.id, u.email, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
    .get(id) as
      | {
          token_hash: string;
          expires_at: string;
          revoked_at: string | null;
          id: string;
          email: string;
          created_at: string;
        }
      | undefined;
  if (!row || row.revoked_at || row.expires_at <= new Date().toISOString()) return null;
  if (!safeHashEqual(sha256(secret), row.token_hash)) return null;
  return { id: row.id, email: row.email, created_at: row.created_at, sessionId: id };
}

export function revokeSession(db: Database, sessionId: string | undefined) {
  if (sessionId) {
    db.prepare("UPDATE sessions SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?")
      .run(new Date().toISOString(), sessionId);
  }
}

/**
 * Change a password. Requires the current password even when the caller is
 * already signed in, so a borrowed or unattended session cannot take the
 * account over.
 *
 * Every other session is invalidated and a fresh one is issued for the caller:
 * a credential change must end any session that predates it.
 */
export async function changePassword(
  db: Database,
  userId: string,
  currentSessionId: string | undefined,
  currentPasswordInput: unknown,
  nextPasswordInput: unknown,
) {
  const nextPassword = requirePassword(nextPasswordInput);
  assert(
    typeof currentPasswordInput === "string" && currentPasswordInput.length > 0,
    400,
    "current_password_required",
    "Enter your current password",
  );
  const user = db.prepare("SELECT id, email, password_hash, created_at FROM users WHERE id = ?")
    .get(userId) as UserRow | undefined;
  assert(user, 401, "authentication_required", "Sign in to continue");
  assert(
    await bcrypt.compare(currentPasswordInput, user.password_hash),
    401,
    "current_password_incorrect",
    "That is not your current password",
  );
  assert(
    nextPassword !== currentPasswordInput,
    400,
    "password_unchanged",
    "Choose a password you have not used here before",
  );

  const passwordHash = await hashPassword(nextPassword);
  const now = new Date().toISOString();
  return transaction(db, () => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, userId);
    const revoked = db.prepare(`UPDATE sessions SET revoked_at = ?
      WHERE user_id = ? AND revoked_at IS NULL`)
      .run(now, userId);
    // Audit where there is a household to audit; an account without one still
    // has its sessions revoked, which is the security-relevant part.
    const household = db.prepare(
      "SELECT household_id FROM household_memberships WHERE user_id = ? ORDER BY created_at LIMIT 1",
    ).get(userId) as { household_id: string } | undefined;
    if (household) {
      recordEvent(db, household.household_id, "account_password_changed", userId, userId, {
        sessions_revoked: String(revoked.changes),
      });
    }
    return {
      revokedSessions: Number(revoked.changes),
      session: createSession(db, userId, SESSION_DAYS),
    };
  });
}

/**
 * Delete an account and everything it owns.
 *
 * The two household constraints are handled explicitly rather than left to a
 * cascade, because "orphaned data" is a real failure here:
 *
 *   - an account that OWNS a household must either transfer it first or ask
 *     for it to be deleted, otherwise the household would be left with no
 *     owner, which the one-owner index forbids;
 *   - an account that is the SOLE member is told to delete the household, so
 *     the "transfer ownership" advice is never impossible to follow.
 *
 * The caller's own session is revoked by the cascade on `users`.
 */
export function deleteAccount(
  db: Database,
  userId: string,
  options: { deleteHouseholds?: boolean } = {},
) {
  const membership = db.prepare(
    "SELECT household_id, role, household_name FROM household_memberships WHERE user_id = ? ORDER BY created_at",
  ).all(userId) as Array<{ household_id: string; role: "owner" | "member"; household_name: string }>;

  const owned = membership.filter((row) => row.role === "owner");
  if (owned.length > 0 && !options.deleteHouseholds) {
    throw new BackendError(
      409,
      "ownership_transfer_required",
      "Transfer ownership to your partner, or confirm deleting your household, before deleting this account",
    );
  }

  return transaction(db, () => {
    // Record household removals before the cascade, so the trail survives it.
    for (const row of owned) {
      requireOwner(db, row.household_id, userId);
      recordDeletionEvent(db, {
        householdId: row.household_id,
        householdName: row.household_name,
        actorUserId: userId,
        reason: "deleted",
      });
      db.prepare("DELETE FROM households WHERE id = ?").run(row.household_id);
    }
    for (const row of membership) {
      if (row.role === "owner") continue;
      recordEvent(db, row.household_id, "member_removed", userId, userId, {
        how: "account_deleted",
      });
    }
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    return { deletedHouseholds: owned.length };
  });
}
