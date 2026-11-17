import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { createSession, hashPassword, registerUser, verifyPassword } from "../src/lib/server/auth";
import {
  completePasswordRecovery,
  configureRecoveryTransport,
  recoveryEnabled,
  requestPasswordRecovery,
} from "../src/lib/server/recovery";

let db: Database;
const originalFrom = process.env.NOTICED_RECOVERY_FROM;

beforeEach(() => {
  db = openDatabase(":memory:");
  configureRecoveryTransport(null);
  delete process.env.NOTICED_RECOVERY_FROM;
});

afterEach(() => {
  db.close();
  configureRecoveryTransport(null);
  if (originalFrom === undefined) delete process.env.NOTICED_RECOVERY_FROM;
  else process.env.NOTICED_RECOVERY_FROM = originalFrom;
});

async function account() {
  return registerUser(db, "recovery@example.com", "correct-horse-battery-staple");
}

describe("password recovery", () => {
  it("stays off until a transport and a sender address are configured", async () => {
    await account();
    expect(recoveryEnabled()).toBe(false);
    // Even the request answers uniformly: the caller learns nothing.
    expect(await requestPasswordRecovery(db, "recovery@example.com")).toEqual({ accepted: true });
    await expect(completePasswordRecovery(db, "anything", "hash")).rejects.toThrowError(/not configured/i);
  });

  it("issues a single-use token that sets a new password and revokes sessions", async () => {
    const user = await account();
    const session = createSession(db, user.id, 30);
    const sent: string[] = [];
    process.env.NOTICED_RECOVERY_FROM = "noticed@example.com";
    configureRecoveryTransport(async ({ token }) => {
      sent.push(token);
    });
    expect(recoveryEnabled()).toBe(true);

    expect(await requestPasswordRecovery(db, "recovery@example.com")).toEqual({ accepted: true });
    expect(sent).toHaveLength(1);
    const token = sent[0]!;
    const stored = db.prepare("SELECT token_hash FROM password_reset_tokens").get() as { token_hash: string };
    expect(stored.token_hash).not.toBe(token);

    expect(await completePasswordRecovery(db, token, await hashPassword("a-brand-new-password"))).toBe(true);
    expect(await verifyPassword(db, "recovery@example.com", "a-brand-new-password")).not.toBeNull();

    const sessionId = session.token.split(".")[0];
    const revoked = db.prepare("SELECT revoked_at FROM sessions WHERE id = ?").get(sessionId) as { revoked_at: string | null };
    expect(revoked.revoked_at).not.toBeNull();
    // A second use of the same token cannot change the password again.
    await expect(completePasswordRecovery(db, token, "another-hash")).rejects.toThrowError(/no longer valid/i);
  });

  it("rolls the whole redemption back if any write fails", async () => {
    await account();
    process.env.NOTICED_RECOVERY_FROM = "noticed@example.com";
    const sent: string[] = [];
    configureRecoveryTransport(async ({ token }) => {
      sent.push(token);
    });
    await requestPasswordRecovery(db, "recovery@example.com");
    const before = (db.prepare("SELECT password_hash FROM users").get() as { password_hash: string }).password_hash;
    // Break the LAST write in the sequence. The token and password writes must
    // be undone with it, or the owner is locked out with a spent link.
    db.exec("DROP TABLE sessions");
    await expect(completePasswordRecovery(db, sent[0]!, await hashPassword("new-password"))).rejects.toThrow();
    const token = db.prepare("SELECT consumed_at FROM password_reset_tokens").get() as { consumed_at: string | null };
    const after = (db.prepare("SELECT password_hash FROM users").get() as { password_hash: string }).password_hash;
    expect(token.consumed_at).toBeNull();
    expect(after).toBe(before);
  });

  it("rejects an unknown token without touching any account", async () => {
    await account();
    process.env.NOTICED_RECOVERY_FROM = "noticed@example.com";
    configureRecoveryTransport(async () => {});
    await expect(completePasswordRecovery(db, "not-the-token", "hash")).rejects.toThrowError(/no longer valid/i);
  });
});

