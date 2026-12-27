import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { createSession, registerUser } from "../src/lib/server/auth";
import { createHousehold, removeMember } from "../src/lib/server/households";
import { createItem, setItemCarriedBy } from "../src/lib/server/items";

let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.close();
});

async function twoPersonHousehold() {
  const owner = await registerUser(db, "owner@example.com", "correct-horse-battery-staple");
  const partner = await registerUser(db, "partner@example.com", "correct-horse-battery-staple");
  const { householdId } = createHousehold(db, owner.id, "Alex", "#6366f1");
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO household_memberships
       (household_id, user_id, role, display_name, color, created_at, updated_at)
     VALUES (?, ?, 'member', ?, ?, ?, ?)`,
  ).run(householdId, partner.id, "Sam", "#f59e0b", now, now);
  return { owner, partner, householdId };
}

function membershipOf(householdId: string, userId: string) {
  return db
    .prepare("SELECT role FROM household_memberships WHERE household_id = ? AND user_id = ?")
    .get(householdId, userId) as { role: string } | undefined;
}

function removedEvents(householdId: string) {
  return (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM household_audit_events WHERE household_id = ? AND action = 'member_removed'",
      )
      .get(householdId) as { n: number }
  ).n;
}

describe("removing a member", () => {
  it("rolls the whole removal back if a later write fails", async () => {
    const { owner, partner, householdId } = await twoPersonHousehold();
    createSession(db, partner.id, 30);
    const item = createItem(db, partner.id, householdId, "Book the boiler service", null);
    setItemCarriedBy(db, partner.id, item.id, true);

    // Break the LAST write in the sequence (session revocation). The membership
    // delete, the carry clear and the audit event must be undone with it, or a
    // removed partner keeps a live session and the record says they left.
    db.exec("DROP TABLE sessions");
    expect(() => removeMember(db, owner.id, householdId, partner.id)).toThrow();

    expect(membershipOf(householdId, partner.id)).toBeDefined();
    const carried = db.prepare("SELECT carried_by_user_id FROM items WHERE id = ?").get(item.id) as {
      carried_by_user_id: string | null;
    };
    expect(carried.carried_by_user_id).toBe(partner.id);
    expect(removedEvents(householdId)).toBe(0);
  });

  it("removes the member, clears their carries and revokes their sessions", async () => {
    const { owner, partner, householdId } = await twoPersonHousehold();
    const session = createSession(db, partner.id, 30);
    const sessionId = session.token.split(".")[0];
    const item = createItem(db, partner.id, householdId, "Book the boiler service", null);
    setItemCarriedBy(db, partner.id, item.id, true);

    expect(removeMember(db, owner.id, householdId, partner.id)).toBe(true);

    expect(membershipOf(householdId, partner.id)).toBeUndefined();
    const carried = db.prepare("SELECT carried_by_user_id FROM items WHERE id = ?").get(item.id) as {
      carried_by_user_id: string | null;
    };
    expect(carried.carried_by_user_id).toBeNull();
    const revoked = db.prepare("SELECT revoked_at FROM sessions WHERE id = ?").get(sessionId) as {
      revoked_at: string | null;
    };
    expect(revoked.revoked_at).not.toBeNull();
    expect(removedEvents(householdId)).toBe(1);
  });
});
