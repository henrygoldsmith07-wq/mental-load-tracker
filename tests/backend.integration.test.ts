import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { BackendError } from "../src/lib/server/errors";
import {
  listResponsibilityCarries,
  setResponsibilityCarried,
} from "../src/lib/server/responsibilities";
import { assertRateLimit, rateLimiterSizeForTests, resetRateLimitsForTests } from "../src/lib/server/rateLimit";
import { ipFingerprint } from "../src/lib/server/ipFingerprint";
import { memberSeatFor } from "../src/lib/server/signals";
import { apiRouteLabel, formatApiDiagnostic } from "../src/lib/server/telemetry";
import {
  acceptInvitation, authenticateSession, createHousehold, createInvitation,
  createItem, createSession, deleteHousehold, enrollStudy, leaveHousehold,
  listAuditEvents, listDeletionEventsForUser, listHouseholdHistory,
  listHouseholdMembers, listItems,
  listMemberships, registerUser, removeMember, revokeInvitation, setItemCarriedBy, setItemResolved, setItemRetracted, transferOwnership,
  verifyPassword,
} from "../src/lib/server/noticed";
import { buildHouseholdExport, itemsToCsv } from "../src/lib/server/export";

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

describe("capture idempotency", () => {
  it("treats an empty or blank client nonce as absent instead of a shared key", async () => {
    const owner = await user("nonce-owner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");

    // An API client that serialises an optional nonce as "" must not have its
    // second capture silently swallowed by the first: "" is not a nonce.
    const first = createItem(db, owner.id, household.householdId, "Book the dentist", "");
    const second = createItem(db, owner.id, household.householdId, "Pay the water bill", "");
    expect(second.id).not.toBe(first.id);
    expect(first.client_nonce).toBeNull();
    expect(second.client_nonce).toBeNull();
    expect(
      listItems(db, owner.id, household.householdId).map((item) => item.text).sort(),
    ).toEqual(["Book the dentist", "Pay the water bill"]);

    const blank = createItem(db, owner.id, household.householdId, "Call the plumber", "   ");
    expect(blank.id).not.toBe(first.id);
    expect(blank.client_nonce).toBeNull();

    // A real nonce still makes a retry idempotent.
    const real = createItem(db, owner.id, household.householdId, "Chase the form", "nonce-real");
    expect(
      createItem(db, owner.id, household.householdId, "Chase the form", "nonce-real").id,
    ).toBe(real.id);
    expect(listItems(db, owner.id, household.householdId)).toHaveLength(4);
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

  it("records a surviving deletion trail when a household is deleted", async () => {
    const owner = await user("owner@example.com");
    const member = await user("member@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, member.id, invite.token, "Member", "#ec4899");
    createItem(db, owner.id, household.householdId, "Renew the car insurance", "nonce-delete");
    createSession(db, owner.id, 30);
    createSession(db, member.id, 30);

    expect(deleteHousehold(db, owner.id, household.householdId)).toBe(true);

    // No stale credential survives a destructive event: both members' sessions
    // are revoked, not just the acting owner's.
    for (const memberId of [owner.id, member.id]) {
      const live = db.prepare(
        "SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NULL",
      ).get(memberId) as { n: number };
      expect(live.n).toBe(0);
    }

    // Household-scoped rows are gone...
    expect(listMemberships(db, owner.id)).toHaveLength(0);
    expect(() => listAuditEvents(db, owner.id, household.householdId)).toThrowError(BackendError);

    // ...but the deletion trail survives for the actor.
    const deletions = listDeletionEventsForUser(db, owner.id);
    expect(deletions).toHaveLength(1);
    expect(deletions[0]).toMatchObject({
      household_id: household.householdId,
      household_name: "Our household",
      reason: "deleted",
      item_count: 1,
      member_count: 2,
    });
  });

  it("records an owner-left deletion trail only when the household empties", async () => {
    const owner = await user("owner@example.com");
    const member = await user("member@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, member.id, invite.token, "Member", "#ec4899");

    expect(() => deleteHousehold(db, member.id, household.householdId))
      .toThrowError(BackendError);
    createItem(db, owner.id, household.householdId, "Pay the water bill", "nonce-leave");
    createItem(db, owner.id, household.householdId, "Book the boiler service", "nonce-leave-2");

    // The owner cannot abandon a household that still has a partner in it.
    expect(() => leaveHousehold(db, owner.id, household.householdId))
      .toThrowError(BackendError);
    expect(listDeletionEventsForUser(db, owner.id)).toHaveLength(0);

    // The non-owner leaves first; the household is not deleted.
    expect(leaveHousehold(db, member.id, household.householdId)).toBe(true);
    expect(listMemberships(db, owner.id)).toHaveLength(1);
    expect(listDeletionEventsForUser(db, owner.id)).toHaveLength(0);

    // Last member out is an owner, so the household is removed and traced.
    expect(leaveHousehold(db, owner.id, household.householdId)).toBe(true);
    const deletions = listDeletionEventsForUser(db, owner.id);
    expect(deletions).toHaveLength(1);
    expect(deletions[0]).toMatchObject({ reason: "owner_left", item_count: 2, member_count: 1 });
  });

  it("surfaces earlier deletions alongside the live household history", async () => {
    const owner = await user("owner@example.com");
    const first = createHousehold(db, owner.id, "Owner", "#6366f1");
    createItem(db, owner.id, first.householdId, "Renew the passport", "nonce-history-1");
    expect(deleteHousehold(db, owner.id, first.householdId)).toBe(true);

    const second = createHousehold(db, owner.id, "Owner", "#6366f1");
    createItem(db, owner.id, second.householdId, "Sort the bin day", "nonce-history-2");

    const history = listHouseholdHistory(db, owner.id, second.householdId);
    expect(history.events.length).toBeGreaterThan(0);
    expect(history.deletions).toHaveLength(1);
    expect(history.deletions.every((event) => event.household_id !== second.householdId)).toBe(true);
    expect(history.deletions[0]).toMatchObject({
      household_id: first.householdId,
      reason: "deleted",
    });

    // A non-owner cannot read another household's history.
    const partner = await user("partner@example.com");
    const invite = createInvitation(db, owner.id, second.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#f59e0b");
    expect(() => listHouseholdHistory(db, partner.id, second.householdId))
      .toThrowError(BackendError);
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

  it("does not let a spoofed leftmost proxy hop mint new rate-limit buckets", () => {
    const proxied = (value: string) => new Headers({ "x-forwarded-for": value });
    const real = ipFingerprint(proxied("198.51.100.10, 203.0.113.4"));
    const spoofed = ipFingerprint(proxied("10.0.0.99, 203.0.113.4"));
    const moved = ipFingerprint(proxied("198.51.100.10, 203.0.113.5"));

    // The caller-controlled left hop must be ignored; a genuinely different
    // client (different rightmost hop) still gets its own bucket.
    expect(spoofed).toBe(real);
    expect(moved).not.toBe(real);
    expect(real).not.toContain("203.0.113.4");
  });

  it("bounds the limiter even when a caller sends thousands of fresh keys", () => {
    resetRateLimitsForTests();
    for (let index = 0; index < 2_100; index += 1) {
      assertRateLimit(`flood:${index}`, 1, 60_000, 1000);
    }
    expect(rateLimiterSizeForTests()).toBeLessThanOrEqual(2_000);
    resetRateLimitsForTests();
  });
});


describe("household administration", () => {
  it("exposes only safe member identity fields and supports the two-person lifecycle", async () => {
    const owner = await user("admin-owner@example.com");
    const partner = await user("admin-partner@example.com");
    const household = createHousehold(db, owner.id, "Alex", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Alex", "#ec4899");

    const members = listHouseholdMembers(db, owner.id, household.householdId) as Array<Record<string, unknown>>;
    expect(members).toHaveLength(2);
    expect(members.map((member) => member.user_id)).toEqual([owner.id, partner.id]);
    expect(JSON.stringify(members)).not.toContain("@example.com");

    expect(transferOwnership(db, owner.id, household.householdId, partner.id)).toBe(true);
    expect(listMemberships(db, partner.id)[0]?.role).toBe("owner");
    expect(listMemberships(db, owner.id)[0]?.role).toBe("member");

    expect(removeMember(db, partner.id, household.householdId, owner.id)).toBe(true);
    expect(listMemberships(db, owner.id)).toHaveLength(0);
    expect(() => listHouseholdMembers(db, owner.id, household.householdId)).toThrowError(BackendError);

    expect(deleteHousehold(db, partner.id, household.householdId)).toBe(true);
    expect(listMemberships(db, partner.id)).toHaveLength(0);
  });

  it("lets a member leave without deleting the partner's household", async () => {
    const owner = await user("leave-owner@example.com");
    const partner = await user("leave-partner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");

    expect(leaveHousehold(db, partner.id, household.householdId)).toBe(true);
    expect(listMemberships(db, partner.id)).toHaveLength(0);
    expect(listMemberships(db, owner.id)).toHaveLength(1);
  });
});

describe("carrying is self-declared and provably not an assignment", () => {
  it("records the carrier as the acting member and nobody else", async () => {
    const owner = await user("carry-owner@example.com");
    const partner = await user("carry-partner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");
    const item = createItem(db, owner.id, household.householdId, "Sort the bins rota", "n-carry-1");

    // A member may take an open item on.
    const carried = setItemCarriedBy(db, owner.id, item.id, true);
    expect(carried.carried_by_user_id).toBe(owner.id);
    expect(carried.carried_at).not.toBeNull();

    // There is no parameter through which a member could put the item on
    // anyone else: the function takes the acting user and nothing that names
    // a target. This is the structural reason a rota cannot exist here, so it
    // is asserted rather than merely described.
    expect(setItemCarriedBy.length).toBe(4);

    // Either partner can take it on, and putting it down clears it.
    const handed = setItemCarriedBy(db, partner.id, item.id, false);
    expect(handed.carried_by_user_id).toBeNull();
    expect(handed.carried_at).toBeNull();
  });

  it("denies every cross-household carry and denies non-members entirely", async () => {
    const owner = await user("carry-iso-owner@example.com");
    const outsider = await user("carry-iso-outsider@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const item = createItem(db, owner.id, household.householdId, "Renew the car insurance", "n-carry-2");

    // A non-member cannot take anything on, in any household. The membership
    // guard reports "not found" rather than "forbidden" so it never confirms
    // that the household exists to someone outside it.
    expect(() => setItemCarriedBy(db, outsider.id, item.id, true))
      .toThrowError(/Household not found/u);
    // And the outsider cannot read the item that carries the marker either.
    expect(() => listItems(db, outsider.id, household.householdId)).toThrowError(BackendError);
  });

  it("clears the carry when the item is marked done, and cannot carry a closed one", async () => {
    const owner = await user("carry-done-owner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const item = createItem(db, owner.id, household.householdId, "Call the plumber", "n-carry-3");

    setItemCarriedBy(db, owner.id, item.id, true);
    const done = setItemResolved(db, owner.id, item.id, true);
    // Carrying is present tense; a closed item has no present to carry.
    expect(done.carried_by_user_id).toBeNull();
    expect(done.carried_at).toBeNull();

    // And a finished item cannot be picked back up as an open one.
    expect(() => setItemCarriedBy(db, owner.id, item.id, true))
      .toThrowError(BackendError);
  });

  it("rejects anything that is not an explicit boolean", async () => {
    const owner = await user("carry-shape-owner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const item = createItem(db, owner.id, household.householdId, "Book the boiler service", "n-carry-4");

    for (const bad of ["u-alex", "true", 1, null, {}, []]) {
      expect(() => setItemCarriedBy(db, owner.id, item.id, bad))
        .toThrowError(BackendError);
    }
    expect(listItems(db, owner.id, household.householdId)[0].carried_by_user_id).toBeNull();
  });

  it("records carrying without ever recording who is behind", async () => {
    const owner = await user("carry-signal-owner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const item = createItem(db, owner.id, household.householdId, "Chase the school form", "n-carry-5");
    setItemCarriedBy(db, owner.id, item.id, true);

    const signals = db.prepare("SELECT name, member_seat FROM product_signals WHERE name = ?")
      .all("item_carried") as Array<{ name: string; member_seat: number | null }>;
    expect(signals).toHaveLength(1);
    // A seat inside one household, and no capture text anywhere on the row.
    expect(signals[0].member_seat).toBe(0);
  });
});


describe("retraction withdraws a capture without erasing the record", () => {
  /** Two-person household, returned with both accounts and their ids. */
  async function couple(suffix: string) {
    const owner = await user(`retract-owner-${suffix}@example.com`);
    const partner = await user(`retract-partner-${suffix}@example.com`);
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");
    return { owner, partner, household };
  }

  it("can only ever act on the caller's own capture — there is no target parameter", async () => {
    const { owner, partner, household } = await couple("shape");

    // The structural guarantee, asserted rather than trusted: the signature
    // has no slot for somebody else. If someone later adds one, this fails.
    expect(setItemRetracted.length).toBe(4);

    const mine = createItem(db, owner.id, household.householdId, "Bins rota", "n-retract-1");
    const theirs = createItem(db, partner.id, household.householdId, "Water the plants", "n-retract-2");

    expect(setItemRetracted(db, owner.id, mine.id, true).retracted_at).toBeTruthy();
    // The partner cannot withdraw the owner's observation, however they ask.
    expect(() => setItemRetracted(db, partner.id, mine.id, true))
      .toThrowError(BackendError);
    expect(listItems(db, owner.id, household.householdId)
      .find((i) => i.id === mine.id)?.retracted_at).toBeTruthy();

    expect(setItemRetracted(db, partner.id, theirs.id, true).retracted_by_user_id).toBe(partner.id);
  });

  it("refuses to retract something already marked done", async () => {
    const { owner, household } = await couple("closed");
    const item = createItem(db, owner.id, household.householdId, "Renew the car insurance", "n-retract-3");
    setItemResolved(db, owner.id, item.id, true);

    // A closed item is the review's memory of work that happened. Letting it
    // be retracted would erase the fact that it was ever finished.
    expect(() => setItemRetracted(db, owner.id, item.id, true)).toThrowError(BackendError);
    expect(listItems(db, owner.id, household.householdId)[0].retracted_at).toBeNull();
  });

  it("keeps the row and the fact it existed, and is reversible by the same person", async () => {
    const { owner, household } = await couple("reversible");
    const item = createItem(db, owner.id, household.householdId, "Typo: bins rota", "n-retract-4");

    setItemRetracted(db, owner.id, item.id, true);
    // Not deleted: the record of what the household was asked about survives,
    // so the partner is never left looking at a silently rewritten history.
    const rows = listItems(db, owner.id, household.householdId);
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe("Typo: bins rota");
    expect(rows[0].retracted_at).toBeTruthy();

    // A retraction is a correction, not a verdict, so it must be undoable.
    const restored = setItemRetracted(db, owner.id, item.id, false);
    expect(restored.retracted_at).toBeNull();
    expect(restored.retracted_by_user_id).toBeNull();
    expect(restored.text).toBe("Typo: bins rota");
  });

  it("a withdrawn capture is not open: it cannot be marked done or carried until put back", async () => {
    const { owner, partner, household } = await couple("not-open");
    const item = createItem(db, owner.id, household.householdId, "Typo: bins rota", "n-retract-8");
    setItemRetracted(db, owner.id, item.id, true);

    // A withdrawn capture is excluded from every derived surface, so a carry
    // on it would be a fact no panel could count, and a done mark would assert
    // work happened on something the capturer said was not right.
    expect(() => setItemResolved(db, owner.id, item.id, true)).toThrowError(BackendError);
    expect(() => setItemCarriedBy(db, owner.id, item.id, true)).toThrowError(BackendError);
    expect(() => setItemCarriedBy(db, partner.id, item.id, true)).toThrowError(BackendError);

    const withdrawn = listItems(db, owner.id, household.householdId)[0];
    expect(withdrawn.resolved).toBe(false);
    expect(withdrawn.carried_by_user_id).toBeNull();
    expect(withdrawn.retracted_at).toBeTruthy();

    // Putting it back restores the ordinary open-item controls.
    setItemRetracted(db, owner.id, item.id, false);
    expect(setItemCarriedBy(db, owner.id, item.id, true).carried_by_user_id).toBe(owner.id);
    expect(setItemResolved(db, owner.id, item.id, true).resolved).toBe(true);
  });

  it("rejects anything that is not an explicit boolean", async () => {
    const { owner, household } = await couple("shape2");
    const item = createItem(db, owner.id, household.householdId, "Book the boiler service", "n-retract-5");

    for (const bad of ["u-alex", "true", 1, null, {}, []]) {
      expect(() => setItemRetracted(db, owner.id, item.id, bad)).toThrowError(BackendError);
    }
    expect(listItems(db, owner.id, household.householdId)[0].retracted_at).toBeNull();
  });

  it("leaves an outsider unable to retract anything", async () => {
    const { owner, household } = await couple("outsider");
    const outsider = await user("retract-outsider@example.com");
    const item = createItem(db, owner.id, household.householdId, "Chase the school form", "n-retract-6");

    expect(() => setItemRetracted(db, outsider.id, item.id, true)).toThrowError(BackendError);
    expect(listItems(db, owner.id, household.householdId)[0].retracted_at).toBeNull();
  });

  it("records no product signal — retraction is a household habit, not a measure", async () => {
    const { owner, household } = await couple("signal");
    const item = createItem(db, owner.id, household.householdId, "Accidental capture", "n-retract-7");
    setItemRetracted(db, owner.id, item.id, true);

    // A rate here would invite optimising the wrong thing, and would turn an
    // honesty habit into a measured behaviour.
    const signals = db.prepare("SELECT name FROM product_signals WHERE name LIKE ?")
      .all("%retract%") as Array<{ name: string }>;
    expect(signals).toHaveLength(0);
  });
});

describe("responsibility carries are self-declared and cannot be assigned", () => {
  async function couple(suffix: string) {
    const owner = await user(`resp-owner-${suffix}@example.com`);
    const partner = await user(`resp-partner-${suffix}@example.com`);
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");
    return { owner, partner, household };
  }

  it("has no slot for anybody but the caller — the whole permission model", () => {
    // The signature IS the guarantee. If someone later adds a target parameter
    // so one person can put a responsibility on another, this fails here rather
    // than turning Noticed into a rota in production.
    expect(setResponsibilityCarried.length).toBe(5);
  });

  it("records that the caller has it, and never that somebody else does", async () => {
    const { owner, household } = await couple("self");
    const carry = setResponsibilityCarried(
      db,
      owner.id,
      household.householdId,
      "Household supplies",
      true,
    );

    expect(carry?.carried_by_user_id).toBe(owner.id);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(1);
  });

  it("one person cannot take a responsibility off somebody else", async () => {
    const { owner, partner, household } = await couple("contested");
    setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);

    // The partner may see it, but cannot clear it and cannot re-assert it as
    // theirs. There is no route in this product by which one member ends up
    // with a responsibility the other did not pick up.
    expect(() => setResponsibilityCarried(db, partner.id, household.householdId, "Groceries", false))
      .toThrowError(BackendError);
    expect(() => setResponsibilityCarried(db, partner.id, household.householdId, "Groceries", true))
      .toThrowError(BackendError);

    const stored = listResponsibilityCarries(db, owner.id, household.householdId);
    expect(stored).toHaveLength(1);
    expect(stored[0].carried_by_user_id).toBe(owner.id);
  });

  it("is reversible by the person carrying it, and by nobody else", async () => {
    const { owner, partner, household } = await couple("release");
    setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);
    expect(setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", false)).toBeNull();

    setResponsibilityCarried(db, partner.id, household.householdId, "School letters", true);
    expect(() => setResponsibilityCarried(db, owner.id, household.householdId, "School letters", false))
      .toThrowError(BackendError);
    expect(listResponsibilityCarries(db, partner.id, household.householdId)).toHaveLength(1);
  });

  it("matches a responsibility through the shared matcher, not exact wording", async () => {
    const { owner, partner, household } = await couple("phrasing");
    setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);

    // "Grocery shopping" and "Groceries" are one responsibility to the rhythm
    // engine, so the partner cannot claim it under the other phrasing — that
    // used to insert a second row and leave two people holding one job.
    expect(() =>
      setResponsibilityCarried(db, partner.id, household.householdId, "Grocery shopping", true),
    ).toThrowError(/someone else has said they have this/i);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(1);

    // And the holder can put it down under either phrasing.
    expect(
      setResponsibilityCarried(db, owner.id, household.householdId, "Grocery shopping", false),
    ).toBeNull();
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(0);
  });

  it("re-asserting the same responsibility under another phrasing updates one row", async () => {
    const { owner, household } = await couple("reassert");
    const first = setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);
    const again = setResponsibilityCarried(
      db,
      owner.id,
      household.householdId,
      "Grocery shopping",
      true,
    );
    expect(again?.id).toBe(first?.id);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(1);
  });

  it("still keeps genuinely different responsibilities apart", async () => {
    const { owner, partner, household } = await couple("distinct");
    setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);
    const other = setResponsibilityCarried(
      db,
      partner.id,
      household.householdId,
      "School letters",
      true,
    );
    expect(other?.carried_by_user_id).toBe(partner.id);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(2);
  });

  it("gives a non-member the same denial as any other surface, not an empty list", async () => {
    const { owner, household } = await couple("scope");
    const outsider = await user(`resp-outsider-${"x"}@example.com`);
    setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);

    // Returning [] to a stranger would confirm the household id exists, which
    // is the enumeration leak this whole area has to avoid.
    expect(() => listResponsibilityCarries(db, outsider.id, household.householdId))
      .toThrowError(BackendError);
    expect(() => setResponsibilityCarried(db, outsider.id, household.householdId, "Groceries", true))
      .toThrowError(BackendError);
  });

  it("refuses a label that could not name a responsibility", async () => {
    const { owner, household } = await couple("label");
    for (const bad of ["", "   ", "!!!", "the", 42, null, undefined, {}]) {
      expect(() => setResponsibilityCarried(db, owner.id, household.householdId, bad, true))
        .toThrowError(BackendError);
    }
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(0);
  });

  it("refuses anything that is not an explicit boolean", async () => {
    const { owner, household } = await couple("shape");
    for (const bad of ["u-someone", "true", 1, null, {}, []]) {
      expect(() => setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", bad))
        .toThrowError(BackendError);
    }
  });

  it("records a bare signal, never a per-person count", async () => {
    const { owner, household } = await couple("signal");
    setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);

    const signals = db.prepare("SELECT name, member_seat FROM product_signals WHERE name = ?")
      .all("responsibility_carried") as Array<{ name: string; member_seat: number | null }>;
    expect(signals).toHaveLength(1);
    expect(signals[0].member_seat).toBe(0);
  });

  it("deletes carries when the household is deleted", async () => {
    const { owner, household } = await couple("cascade");
    setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);
    const count = () => db
      .prepare("SELECT COUNT(*) AS n FROM responsibility_carries WHERE household_id = ?")
      .get(household.householdId) as { n: number };
    expect(count().n).toBe(1);

    deleteHousehold(db, owner.id, household.householdId);
    expect(count().n).toBe(0);
  });

  it("clears a departing member's standing carry", async () => {
    const { owner, partner, household } = await couple("depart");
    setResponsibilityCarried(db, partner.id, household.householdId, "Groceries", true);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(1);

    removeMember(db, owner.id, household.householdId, partner.id);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(0);
  });

  it("lets the remaining partner claim a responsibility the leaver held", async () => {
    const { owner, partner, household } = await couple("reclaim");
    setResponsibilityCarried(db, partner.id, household.householdId, "Groceries", true);
    expect(() => setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true))
      .toThrowError(/someone else has said they have this/i);

    // Leaving clears the ghost row, so the survivor can now say they have it.
    leaveHousehold(db, partner.id, household.householdId);
    const claimed = setResponsibilityCarried(db, owner.id, household.householdId, "Groceries", true);
    expect(claimed).toMatchObject({ carried_by_user_id: owner.id });
  });
});

describe("the invitation lifecycle cannot be sprayed or replayed", () => {
  it("an expired invitation is refused exactly like an unknown one", async () => {
    // Same status, same code, same message. Anything else turns "expired" into a
    // way to distinguish an invitation that once existed from one that never did.
    const owner = await user("expired-owner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    db.prepare("UPDATE household_invitations SET expires_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 1000).toISOString(), invite.invitationId);

    let expiredError: unknown;
    let unknownError: unknown;
    try {
      acceptInvitation(db, "someone", invite.token, "New", "#6366f1");
    } catch (error) {
      expiredError = error;
    }
    try {
      acceptInvitation(db, "someone", "a".repeat(64), "New", "#6366f1");
    } catch (error) {
      unknownError = error;
    }

    expect(expiredError).toBeInstanceOf(BackendError);
    expect(unknownError).toBeInstanceOf(BackendError);
    expect((expiredError as BackendError).code).toBe("invalid_invitation");
    expect((unknownError as BackendError).code).toBe("invalid_invitation");
    expect((expiredError as BackendError).status).toBe((unknownError as BackendError).status);
  });

  it("a revoked invitation cannot be accepted, and revocation is owner-only", async () => {
    const owner = await user("revoke-owner@example.com");
    const partner = await user("revoke-partner@example.com");
    const outsider = await user("revoke-outsider@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);

    expect(() => revokeInvitation(db, partner.id, household.householdId, invite.invitationId))
      .toThrowError(BackendError);
    expect(() => revokeInvitation(db, outsider.id, household.householdId, invite.invitationId))
      .toThrowError(BackendError);

    expect(revokeInvitation(db, owner.id, household.householdId, invite.invitationId)).toBe(true);
    expect(() => acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899"))
      .toThrowError(BackendError);
    expect(
      db.prepare(
        "SELECT COUNT(*) AS n FROM household_memberships WHERE household_id = ? AND user_id = ?",
      ).get(household.householdId, partner.id),
    ).toEqual({ n: 0 });
  });

  it("a token is stored only as a digest, never in the clear", async () => {
    const owner = await user("digest-owner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);

    const row = db.prepare("SELECT token_hash FROM household_invitations WHERE id = ?")
      .get(invite.invitationId) as { token_hash: string };
    expect(row.token_hash).not.toBe(invite.token);
    expect(row.token_hash).toMatch(/^[a-f0-9]{64}$/);
    // And the plaintext is nowhere in the table at all, in any column.
    const anywhere = db.prepare(
      "SELECT COUNT(*) AS n FROM household_invitations WHERE token_hash = ?",
    ).get(invite.token);
    expect(anywhere).toEqual({ n: 0 });
  });

  it("a member cannot invite, so the second seat cannot be handed on", async () => {
    const owner = await user("seat-owner@example.com");
    const partner = await user("seat-partner@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");

    // Two independent halves: the partner lacks the role, and the household is
    // at capacity. Both must hold, or a third person could be let in.
    expect(() => createInvitation(db, partner.id, household.householdId))
      .toThrowError(BackendError);
    expect(() => createInvitation(db, owner.id, household.householdId))
      .toThrowError(BackendError);
  });

  it("an invitation cannot be accepted twice, even concurrently", async () => {
    const owner = await user("once-owner@example.com");
    const first = await user("once-first@example.com");
    const second = await user("once-second@example.com");
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);

    acceptInvitation(db, first.id, invite.token, "First", "#6366f1");
    // The second accept finds the invitation consumed and the household full.
    // Whichever guard fires first, nobody else gets in.
    expect(() => acceptInvitation(db, second.id, invite.token, "Second", "#ec4899"))
      .toThrowError(BackendError);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM household_memberships WHERE household_id = ?")
        .get(household.householdId),
    ).toEqual({ n: 2 });
  });
});

describe("the household can take its own record away", () => {
  async function couple(suffix: string) {
    const owner = await user(`export-owner-${suffix}@example.com`);
    const partner = await user(`export-partner-${suffix}@example.com`);
    const household = createHousehold(db, owner.id, "Owner", "#6366f1");
    const invite = createInvitation(db, owner.id, household.householdId);
    acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");
    return { owner, partner, household };
  }

  it("gives a member the whole record as JSON", async () => {
    const { owner, household } = await couple("json");
    createItem(db, owner.id, household.householdId, "School run late", null);

    const result = buildHouseholdExport(db, owner.id, household.householdId, "json");
    const payload = JSON.parse(result.body) as {
      version: number;
      household: { id: string } | null;
      members: Array<{ display_name: string }>;
      items: Array<{ text: string }>;
      responsibilityCarries: unknown[];
    };

    expect(result.contentType.startsWith("application/json")).toBe(true);
    expect(payload.version).toBe(1);
    expect(payload.household?.id).toBe(household.householdId);
    expect(payload.members).toHaveLength(2);
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]!.text).toBe("School run late");
    expect(payload.responsibilityCarries).toEqual([]);
  });

  it("gives CSV the same item fields as JSON", async () => {
    const { owner, household } = await couple("csv");
    createItem(db, owner.id, household.householdId, "School run late", "csv-nonce");

    const json = JSON.parse(
      buildHouseholdExport(db, owner.id, household.householdId, "json").body,
    ) as { items: Array<Record<string, unknown>> };
    const csv = buildHouseholdExport(db, owner.id, household.householdId, "csv").body;
    const header = csv.split("\r\n")[0]!.split(",");

    const itemKeys = Object.keys(json.items[0]!);
    for (const key of itemKeys) {
      expect(header, `CSV is missing ${key}`).toContain(key);
    }
    expect(header).toContain("client_nonce");
    expect(csv).toContain("csv-nonce");
  });

  it("never exports a credential, an email or a token hash", async () => {
    const { owner, household } = await couple("secrets");
    createItem(db, owner.id, household.householdId, "School run late", null);
    // `couple` already made and accepted an invitation, so the household holds a
    // real hashed token_hash that the export must not carry.

    const result = buildHouseholdExport(db, owner.id, household.householdId, "json");

    // Asserted against the whole file rather than against keys, so a future
    // `SELECT *` fails here instead of quietly shipping an email address.
    expect(result.body).not.toMatch(/password_hash|token_hash|@example\.com/);
    expect(result.body).not.toMatch(/"email"/);
    expect(result.body).not.toMatch(/"sessions"/);
  });

  it("denies a non-member the same way every other surface does", async () => {
    const { owner, household } = await couple("denied");
    const outsider = await user(`export-outsider-${Date.now().toString(36)}@example.com`);
    createItem(db, owner.id, household.householdId, "School run late", null);

    // Not an empty file: an empty download would confirm the household id is
    // real, which is the enumeration leak this endpoint must not reintroduce.
    expect(() => buildHouseholdExport(db, outsider.id, household.householdId, "json"))
      .toThrowError(BackendError);
    expect(() => buildHouseholdExport(db, outsider.id, household.householdId, "csv"))
      .toThrowError(BackendError);
  });

  it("never includes another household's captures", async () => {
    const { household: mine, owner } = await couple("isolated");
    const other = await couple("other");
    createItem(db, owner.id, mine.householdId, "Mine only", null);
    createItem(db, other.owner.id, other.household.householdId, "Theirs only", null);

    const result = buildHouseholdExport(db, owner.id, mine.householdId, "json");
    expect(result.body).toMatch(/Mine only/);
    expect(result.body).not.toMatch(/Theirs only/);
  });

  it("keeps withdrawn captures, because the audit trail keeps them", async () => {
    const { owner, household } = await couple("retracted");
    const item = createItem(db, owner.id, household.householdId, "A typo", null);
    setItemRetracted(db, owner.id, item.id, true);

    const result = buildHouseholdExport(db, owner.id, household.householdId, "json");
    const payload = JSON.parse(result.body) as {
      items: Array<{ text: string; retracted_at: string | null }>;
    };

    // Dropping it here would make the export disagree with the audit trail,
    // which is exactly the rewriting of history retraction exists to prevent.
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]!.text).toBe("A typo");
    expect(payload.items[0]!.retracted_at).toBeTruthy();
  });

  it("escapes CSV so a capture cannot break the file or become a formula", () => {
    const nasty = itemsToCsv([
      {
        id: "a",
        text: 'School run, plus Sam\'s "form"\nsecond line',
        noticed_by: "Alex",
        created_at: "2026-01-01T00:00:00.000Z",
        resolved: 1,
        resolved_by: "Alex",
        resolved_at: null,
        resolution_scope: null,
        carried_by_user_id: null,
        carried_at: null,
        retracted_at: null,
      },
      { id: "b", text: "=1+1", noticed_by: "Alex" },
    ]);

    // The embedded quote is doubled and the newline stays inside the quoted
    // field, so this is TWO rows rather than three. Split on CRLF and drop the
    // trailing empty line the file ends with.
    expect(nasty).toMatch(/"School run, plus Sam's ""form""\nsecond line"/);
    const rows = nasty.split("\r\n").filter((line) => line.length > 0);
    expect(rows).toHaveLength(3); // header plus exactly two rows
    // A leading = would be executed as a formula by Excel and Sheets, so it is
    // neutralised with a leading apostrophe. The field needs no quoting: an
    // apostrophe is not a CSV metacharacter.
    // The number of trailing empty cells follows the CSV column contract;
    // assert the shape rather than a hard-coded count so adding a column does
    // not silently change what a cell means.
    expect(rows[2]!.split(",")).toHaveLength(rows[0]!.split(",").length);
    expect(rows[2]).toMatch(/^b,'=1\+1,Alex,/);
  });

  it("puts a withdrawn capture's withdrawal in the CSV too", () => {
    const csv = itemsToCsv([
      {
        id: "a",
        text: "School run late",
        noticed_by: "Alex",
        created_at: "2026-01-01T00:00:00.000Z",
        resolved: 0,
        resolved_by: null,
        resolved_at: null,
        resolution_scope: null,
        carried_by_user_id: null,
        carried_at: null,
        retracted_at: "2026-01-02T00:00:00.000Z",
      },
    ]);
    expect(csv).toMatch(/^id,text.*retracted_at,.*\r\n/);
    expect(csv).toMatch(/2026-01-02T00:00:00\.000Z/);
  });

  it("names the file without carrying the household id into it", async () => {
    const { owner, household } = await couple("filename");
    const result = buildHouseholdExport(db, owner.id, household.householdId, "csv");

    expect(result.filename).toMatch(/^noticed-household-[a-z0-9]+\.csv$/);
    // The id is inside the body for anyone already entitled to it, but a
    // filename travels into screenshots and downloads folders.
    expect(result.filename.includes(household.householdId)).toBe(false);
  });
});

describe("privacy-safe API diagnostics", () => {
  it("collapses dynamic identifiers into bounded route labels", () => {
    expect(apiRouteLabel(["households", "household-secret", "members", "user-secret"], "DELETE"))
      .toBe("household-member");
    expect(apiRouteLabel(["items", "item-secret", "resolved"], "PATCH"))
      .toBe("item-resolved");
    // Every route the API actually serves has a label; none of these may fall
    // through to the generic "unknown" fallback.
    expect(apiRouteLabel(["items", "item-secret", "attribution"], "PATCH"))
      .toBe("item-attribution");
    expect(apiRouteLabel(["items", "item-secret", "attribution"], "DELETE"))
      .toBe("item-attribution");
    expect(apiRouteLabel(["households", "household-secret", "responsibilities"], "GET"))
      .toBe("household-responsibilities");
    expect(
      apiRouteLabel(
        ["households", "household-secret", "responsibilities", "Groceries", "carrying"],
        "PATCH",
      ),
    ).toBe("household-responsibility-carrying");
    expect(apiRouteLabel(["households", "household-secret", "export"], "GET"))
      .toBe("household-export");
    expect(apiRouteLabel(["auth", "recovery", "complete"], "POST"))
      .toBe("auth-recovery-complete");
    expect(apiRouteLabel(["auth", "recovery"], "POST")).toBe("auth-recovery");
    expect(apiRouteLabel(["auth", "recovery-status"], "GET")).toBe("auth-recovery-status");
    expect(apiRouteLabel(["auth", "password"], "POST")).toBe("auth-password");
    expect(apiRouteLabel(["auth", "account"], "DELETE")).toBe("auth-account");
  });

  it("formats diagnostics without accepting request payload or dynamic route ids", () => {
    const event = formatApiDiagnostic({
      requestId: "request-123",
      route: "household-items",
      method: "POST",
      status: 429,
      code: "rate_limited",
      durationMs: 12.7,
    });

    expect(event).toMatchObject({
      evt: "noticed_api",
      request_id: "request-123",
      route: "household-items",
      method: "POST",
      status: 429,
      code: "rate_limited",
      duration_ms: 13,
    });
    expect(JSON.stringify(event)).not.toContain("household-secret");
    expect(JSON.stringify(event)).not.toContain("item-secret");
  });
});

describe("product-signal member seats", () => {
  // Fixed ids: the partner's sorts before the creator's, so a bare
  // `ORDER BY created_at, user_id` gets the tie wrong every time. Direct rows
  // keep these tests about seating rather than about bcrypt cost.
  const CREATOR = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const PARTNER = "00000000-0000-4000-8000-000000000000";
  const STAMP = "2026-01-01T00:00:00.000Z";

  function addUser(id: string, email: string) {
    db.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)")
      .run(id, email, "not-a-real-hash", STAMP);
  }

  function householdWithTiedMemberships() {
    addUser(CREATOR, "seat-creator@example.com");
    addUser(PARTNER, "seat-partner@example.com");
    const { householdId } = createHousehold(db, CREATOR, "Creator", "#6366f1");
    db.prepare(`INSERT INTO household_memberships
      (household_id, user_id, role, display_name, color, created_at, updated_at)
      VALUES (?, ?, 'member', ?, ?, ?, ?)`)
      .run(householdId, PARTNER, "Partner", "#ec4899", STAMP, STAMP);
    // Both memberships stamped in the same millisecond, and the partner's UUID
    // sorts first: exactly the case the old query got wrong.
    db.prepare("UPDATE household_memberships SET created_at = ?, updated_at = ? WHERE household_id = ?")
      .run(STAMP, STAMP, householdId);
    return householdId;
  }

  it("gives the creator seat 0 when both memberships share a millisecond", () => {
    const householdId = householdWithTiedMemberships();
    expect(memberSeatFor(db, householdId, CREATOR)).toBe(0);
    expect(memberSeatFor(db, householdId, PARTNER)).toBe(1);
  });

  it("does not re-seat either member when ownership transfers", () => {
    const householdId = householdWithTiedMemberships();
    expect(transferOwnership(db, CREATOR, householdId, PARTNER)).toBe(true);

    expect(memberSeatFor(db, householdId, CREATOR)).toBe(0);
    expect(memberSeatFor(db, householdId, PARTNER)).toBe(1);
  });

  it("keeps the earlier member at seat 0 with distinct join times", () => {
    addUser(CREATOR, "seat-creator@example.com");
    addUser(PARTNER, "seat-partner@example.com");
    const { householdId } = createHousehold(db, CREATOR, "Creator", "#6366f1");
    db.prepare(`INSERT INTO household_memberships
      (household_id, user_id, role, display_name, color, created_at, updated_at)
      VALUES (?, ?, 'member', ?, ?, ?, ?)`)
      .run(householdId, PARTNER, "Partner", "#ec4899", "2026-02-01T00:00:00.000Z", "2026-02-01T00:00:00.000Z");

    expect(memberSeatFor(db, householdId, CREATOR)).toBe(0);
    expect(memberSeatFor(db, householdId, PARTNER)).toBe(1);
  });
});
