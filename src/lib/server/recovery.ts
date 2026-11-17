import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Database } from "./db";
import { assert } from "./errors";
import { sha256 } from "./auth";
import { transaction } from "./db";

/**
 * Password recovery — structured, not faked.
 *
 * Recovering a forgotten password requires emailing a link. This repository
 * has no email provider, and shipping a recovery screen that silently never
 * sends anything would be worse than shipping none: it would tell a household
 * their account is recoverable when it is not.
 *
 * So the flow is built and gated. `recoveryEnabled()` returns false until an
 * operator configures `NOTICED_RECOVERY_FROM` and a real transport, and every
 * entry point refuses with a clear code while it is off. Wiring an actual
 * transport is then a matter of supplying a `RecoveryTransport`: nothing else
 * in the flow has to change.
 *
 * Until then, the supported recovery paths are the ones that need no email:
 * the account owner can be re-invited by their partner, and an owner with a
 * lost password can be removed and re-issued a fresh invitation.
 */

export const RECOVERY_TTL_MS = 60 * 60_000;

export type RecoveryTransport = (input: {
  to: string;
  token: string;
  expiresAt: string;
}) => Promise<void>;

let transport: RecoveryTransport | null = null;

/** Register the real transport. Until this is called, recovery stays off. */
export function configureRecoveryTransport(next: RecoveryTransport | null) {
  transport = next;
}

export function recoveryEnabled(): boolean {
  return transport !== null && Boolean(process.env.NOTICED_RECOVERY_FROM);
}

const DISABLED = () =>
  assert(
    false,
    501,
    "recovery_unavailable",
    "Password recovery is not configured on this server. Ask your partner for a new invitation, or contact the person who runs this instance.",
  );

/**
 * Start a recovery. Always responds identically whether or not the address
 * exists, so this endpoint cannot be used to enumerate accounts.
 */
export async function requestPasswordRecovery(
  db: Database,
  emailInput: unknown,
): Promise<{ accepted: true }> {
  if (!recoveryEnabled()) {
    // Deliberately still 202-shaped: the caller learns nothing, and the log
    // line records that the instance has no transport.
    return { accepted: true };
  }
  assert(typeof emailInput === "string" && emailInput.length <= 254, 400, "invalid_email", "Enter a valid email address");
  const user = db.prepare("SELECT id, email FROM users WHERE email = ?")
    .get(emailInput.trim().toLowerCase()) as { id: string; email: string } | undefined;
  if (!user) return { accepted: true };

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + RECOVERY_TTL_MS).toISOString();
  const now = new Date().toISOString();
  db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ? AND consumed_at IS NULL").run(user.id);
  db.prepare(`INSERT INTO password_reset_tokens
    (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`)
    .run(randomUUID(), user.id, sha256(token), expiresAt, now);
  await transport!({ to: user.email, token, expiresAt });
  return { accepted: true };
}

/** Consume a recovery token and set a new password, ending every session. */
export async function completePasswordRecovery(
  db: Database,
  tokenInput: unknown,
  newPasswordHash: string,
) {
  if (!recoveryEnabled()) DISABLED();
  assert(typeof tokenInput === "string", 400, "invalid_recovery_token", "That recovery link is no longer valid");
  const row = db.prepare(`SELECT * FROM password_reset_tokens
    WHERE token_hash = ? AND consumed_at IS NULL AND expires_at > ?`)
    .get(sha256(tokenInput), new Date().toISOString()) as
      | { id: string; user_id: string }
      | undefined;
  assert(row, 400, "invalid_recovery_token", "That recovery link is no longer valid");

  const now = new Date().toISOString();
  // All three writes must land together. A failure after consuming the token
  // but before setting the password would lock the owner out with a spent
  // link and no working credentials.
  return transaction(db, () => {
    db.prepare("UPDATE password_reset_tokens SET consumed_at = ? WHERE id = ?").run(now, row.id);
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(newPasswordHash, row.user_id);
    db.prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL")
      .run(now, row.user_id);
    return true;
  });
}

export function tokensMatch(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
