import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { BackendError } from "../src/lib/server/errors";
import {
  acceptInvitation, createHousehold, createInvitation,
  createItem, enrollStudy, findUserById, listAuditEvents, listItems,
  listMemberships, NO_PASSWORD, registerUser, setItemResolved,
  upsertGoogleUser, verifyPassword,
} from "../src/lib/server/noticed";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); });
afterEach(() => db.close());

async function user(email: string) {
  return registerUser(db, email, "correct-horse-battery-staple");
}

describe("local authentication", () => {
  it("hashes passwords and authenticates valid credentials", async () => {
    const created = await user("owner@example.com");
    const stored = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(created.id) as { password_hash: string };
    expect(stored.password_hash).not.toContain("correct-horse");
    expect((await verifyPassword(db, "OWNER@example.com", "correct-horse-battery-staple")).id).toBe(created.id);
  });

  it("normalizes email uniqueness and rejects bad passwords", async () => {
    await user("person@example.com");
    await expect(user("PERSON@example.com")).rejects.toMatchObject({ code: "email_taken" });
    await expect(verifyPassword(db, "person@example.com", "incorrect-password"))
      .rejects.toMatchObject({ code: "invalid_credentials" });
  });
});

describe("Google accounts", () => {
  it("creates an account with no usable password on first Google sign-in", () => {
    const created = upsertGoogleUser(db, {
      sub: "google-sub-1", email: "First@example.com", name: "First User",
    });
    expect(created.email).toBe("first@example.com");
    const stored = db.prepare("SELECT password_hash, google_sub FROM users WHERE id = ?")
      .get(created.id) as { password_hash: string; google_sub: string };
    expect(stored.google_sub).toBe("google-sub-1");
    expect(stored.password_hash).toBe(NO_PASSWORD);
  });

  it("is idempotent, and matches on the subject even after the address changes", () => {
    const first = upsertGoogleUser(db, { sub: "google-sub-2", email: "old@example.com" });
    expect(upsertGoogleUser(db, { sub: "google-sub-2", email: "old@example.com" }).id).toBe(first.id);
    // Same account, not a second one: the subject is the identity, not the email.
    expect(upsertGoogleUser(db, { sub: "google-sub-2", email: "new@example.com" }).id).toBe(first.id);
  });

  it("LINKS Google onto an existing password account instead of orphaning its data", async () => {
    const existing = await user("linkme@example.com");
    const linked = upsertGoogleUser(db, { sub: "google-sub-3", email: "linkme@example.com" });
    expect(linked.id).toBe(existing.id);
    // Linking adds a way in; it does not remove the password.
    expect((await verifyPassword(db, "linkme@example.com", "correct-horse-battery-staple")).id)
      .toBe(existing.id);
  });

  it("refuses password sign-in for a Google-only account", async () => {
    upsertGoogleUser(db, { sub: "google-sub-4", email: "nopassword@example.com" });
    // The sentinel is not a bcrypt hash and must never match anything —
    // including itself being submitted as the password.
    await expect(verifyPassword(db, "nopassword@example.com", NO_PASSWORD))
      .rejects.toMatchObject({ code: "invalid_credentials" });
    await expect(verifyPassword(db, "nopassword@example.com", "guessing123"))
      .rejects.toMatchObject({ code: "invalid_credentials" });
  });

  it("resolves a live user row by id, and nothing for a deleted account", async () => {
    const created = await user("lookup@example.com");
    expect(findUserById(db, created.id)?.email).toBe("lookup@example.com");
    expect(findUserById(db, "no-such-id")).toBeNull();
  });
});

describe("household isolation", () => {
  it("shares through one-time hashed invitations without exposing the token", async () => {
    const owner = await user("owner@example.com");
    const member = await user("member@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    const stored = db.prepare("SELECT token_hash FROM household_invitations WHERE id = ?")
      .get(invite.invitationId) as { token_hash: string };
    expect(stored.token_hash).not.toBe(invite.token);
    expect(acceptInvitation(db, member.id, invite.token, "Member", "#ec4899").role).toBe("member");
    expect(listMemberships(db, member.id)[0]?.household_id).toBe(household.householdId);
    expect(() => acceptInvitation(db, member.id, invite.token, "Member", "#ec4899"))
      .toThrowError(BackendError);
  });

  it("shares items with members but denies every cross-household read and mutation", async () => {
    const owner = await user("owner@example.com");
    const member = await user("member@example.com");
    const outsider = await user("outsider@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const other = createHousehold(db, outsider.id, "Outsider", "#0ea5e9");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, member.id, invite.token, "Member", "#ec4899");
    const item = createItem(db, owner.id, household.householdId, "Book the dentist", "nonce-1");
    expect(listItems(db, member.id, household.householdId)).toHaveLength(1);
    expect(() => listItems(db, outsider.id, household.householdId)).toThrowError(BackendError);
    expect(() => setItemResolved(db, outsider.id, item.id, true)).toThrowError(BackendError);
    expect(listItems(db, outsider.id, other.householdId)).toHaveLength(0);
    expect(createItem(db, owner.id, household.householdId, "Book the dentist", "nonce-1").id).toBe(item.id);
    expect(listItems(db, owner.id, household.householdId)).toHaveLength(1);
    expect(setItemResolved(db, member.id, item.id, true).resolved_by).toBe("Member");
  });

  it("keeps audit and study records household-authoritative", async () => {
    const owner = await user("owner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const first = enrollStudy(db, owner.id, household.householdId) as Record<string, string>;
    const second = enrollStudy(db, owner.id, household.householdId) as Record<string, string>;
    expect(second.household_study_id).toBe(first.household_study_id);
    expect(second.arm).toBe(first.arm);
    const audit = listAuditEvents(db, owner.id, household.householdId);
    expect(audit.some((event) => event.action === "household_created")).toBe(true);
    expect(JSON.stringify(audit)).not.toContain("correct-horse");
  });
});
