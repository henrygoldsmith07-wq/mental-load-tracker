import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { registerUser } from "../src/lib/server/auth";
import { createHousehold } from "../src/lib/server/households";
import { createItem, setItemResolutionScope, setItemResolved } from "../src/lib/server/items";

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

describe("marking a capture done", () => {
  it("keeps the first resolution when a stale second tap arrives", async () => {
    const { owner, partner, householdId } = await twoPersonHousehold();
    const item = createItem(db, owner.id, householdId, "Book the boiler service", null);

    const first = setItemResolved(db, owner.id, item.id, true);
    setItemResolutionScope(db, owner.id, item.id, "me");

    // The partner's board had not refreshed; their tap must not rewrite who
    // marked it done, when, or the attribution answer already given.
    const second = setItemResolved(db, partner.id, item.id, true);

    expect(second.resolved_by_user_id).toBe(owner.id);
    expect(second.resolved_at).toBe(first.resolved_at);
    expect(second.resolution_scope).toBe("me");
  });
});
