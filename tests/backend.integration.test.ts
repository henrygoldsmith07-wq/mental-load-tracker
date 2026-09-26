import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { BackendError } from "../src/lib/server/errors";
import { assertRateLimit, resetRateLimitsForTests } from "../src/lib/server/rateLimit";
import {
  acceptInvitation, authenticateSession, createHousehold, createInvitation,
  createItem, createSession, enrollStudy, listAuditEvents, listItems,
  listMemberships, registerUser, setItemResolved, verifyPassword,
} from "../src/lib/server/noticed";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); });
afterEach(() => {
  db.close();
  resetRateLimitsForTests();
});

async function user(email: string) {
  return registerUser(db, email, "correct-horse-battery-staple");
}

describe("local authentication", () => {
  it("hashes passwords and opaque sessions while authenticating valid credentials", async () => {
    const created = await user("owner@example.com");
    const stored = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(created.id) as { password_hash: string };
    expect(stored.password_hash).not.toContain("correct-horse");
    expect((await verifyPassword(db, "OWNER@example.com", "correct-horse-battery-staple")).id).toBe(created.id);
    const session = createSession(db, created.id);
    const storedSession = db.prepare("SELECT token_hash FROM sessions").get() as { token_hash: string };
    expect(storedSession.token_hash).not.toBe(session.token);
    expect(authenticateSession(db, session.token)?.id).toBe(created.id);
    expect(authenticateSession(db, `${session.token}tampered`)).toBeNull();
  });

  it("normalizes email uniqueness and rejects bad passwords", async () => {
    await user("person@example.com");
    await expect(user("PERSON@example.com")).rejects.toMatchObject({ code: "email_taken" });
    await expect(verifyPassword(db, "person@example.com", "incorrect-password"))
      .rejects.toMatchObject({ code: "invalid_credentials" });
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


describe("product boundaries", () => {
  it("keeps new accounts to one household and households to two people", async () => {
    const owner = await user("pair-owner@example.com");
    const member = await user("pair-member@example.com");
    const outsider = await user("pair-outsider@example.com");

    const first = createHousehold(db, owner.id, "Owner", "#6366f1");
    expect(() => createHousehold(db, owner.id, "Owner", "#6366f1"))
      .toThrowError(BackendError);

    const invite = createInvitation(db, owner.id, first.householdId);
    acceptInvitation(db, member.id, invite.token, "Member", "#ec4899");
    expect(() => createInvitation(db, owner.id, first.householdId))
      .toThrowError(BackendError);

    createHousehold(db, outsider.id, "Outsider", "#0ea5e9");
    expect(() => acceptInvitation(db, outsider.id, invite.token, "Outsider", "#0ea5e9"))
      .toThrowError(BackendError);
  });

  it("throttles repeated sensitive attempts", () => {
    assertRateLimit("login:test", 2, 60_000, 1000);
    assertRateLimit("login:test", 2, 60_000, 1001);
    expect(() => assertRateLimit("login:test", 2, 60_000, 1002))
      .toThrowError(BackendError);
    expect(() => assertRateLimit("login:test", 2, 60_000, 61_001))
      .not.toThrow();
  });
});
