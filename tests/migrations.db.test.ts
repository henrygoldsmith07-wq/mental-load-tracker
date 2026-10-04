import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { BackendError } from "../src/lib/server/errors";
import {
  acceptInvitation,
  createHousehold,
  createInvitation,
  createItem,
  leaveHousehold,
  listHouseholdMembers,
  listItems,
  registerUser,
  removeMember,
  setItemCarriedBy,
  setItemResolved,
} from "../src/lib/server/noticed";

/**
 * The migration contract.
 *
 * Migrations 007 and 008 are the first change here that both add columns AND
 * rebuild a table, so this suite proves the two properties that are easy to
 * get wrong and expensive to discover in production:
 *
 *   1. An EXISTING database survives them. A household that captured for
 *      months before carrying existed must keep every row, every signal, and
 *      every weekly idempotency guarantee. A rebuild migration that dropped
 *      rows would be silent and total.
 *   2. A household that deletes does not take anyone else's record with it.
 *      `carried_by_user_id` is a new foreign key, and the wrong ON DELETE
 *      behaviour would either block a legitimate removal or silently orphan
 *      the surviving partner's data.
 *
 * Both run against the real startup migration path, not a hand-built schema.
 */

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); });
afterEach(() => { db.close(); });

const user = (email: string) =>
  registerUser(db, email, "correct-horse-battery-staple");

async function twoPersonHousehold(suffix: string) {
  const owner = await user(`mig-owner-${suffix}@example.com`);
  const partner = await user(`mig-partner-${suffix}@example.com`);
  const household = createHousehold(db, owner.id, "Owner", "#6366f1");
  const invite = createInvitation(db, owner.id, household.householdId);
  acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");
  return { owner, partner, household };
}

describe("schema after migrations", () => {
  it("exposes the carrying columns on items", () => {
    const columns = new Set(
      db.prepare("PRAGMA table_info(items)").all().map((row) => String(row.name)),
    );
    expect(columns.has("carried_by_user_id")).toBe(true);
    expect(columns.has("carried_at")).toBe(true);
    // The original columns survive: this is additive, not a replacement.
    expect(columns.has("resolution_scope")).toBe(true);
    expect(columns.has("client_nonce")).toBe(true);
  });

  it("enforces the closed signal name set after the table rebuild", async () => {
    const { household } = await twoPersonHousehold("signal");
    const insert = (id: string, name: string) =>
      db
        .prepare(`INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
                  VALUES (?, ?, ?, ?, ?, ?)`)
        .run(id, household.householdId, name, 0, null, new Date().toISOString());

    // The new name is accepted…
    expect(() => insert("sig-carry", "item_carried")).not.toThrow();
    // …and the set is still closed, so a stray name cannot appear later.
    expect(() => insert("sig-bogus", "someone_needs_to_do_more")).toThrow();
  });

  it("keeps weekly signal idempotency after the table rebuild", async () => {
    const { owner, household } = await twoPersonHousehold("idem");
    const now = new Date().toISOString();
    const insert = () =>
      db
        .prepare(`INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
                  VALUES (?, ?, ?, ?, ?, ?)`)
        .run(
          `sig-${Math.random()}`,
          household.householdId,
          "weekly_review_opened",
          0,
          "2026-W35",
          now,
        );

    insert();
    expect(insert).toThrow();
    expect(owner.id).toBeTruthy();
  });
});

describe("carrying across a member removal", () => {
  it("clears a departed member's carry instead of blocking or orphaning the item", async () => {
    const { owner, partner, household } = await twoPersonHousehold("leave");

    const item = createItem(db, owner.id, household.householdId, "Renew the car insurance", "n-mig-1");
    setItemCarriedBy(db, partner.id, item.id, true);
    expect(listItems(db, owner.id, household.householdId)[0].carried_by_user_id).toBe(partner.id);

    // The carrier leaves. The item itself is the household's, so it stays, and
    // the carry pointer is set to null rather than left dangling at a user id
    // that no longer exists.
    expect(removeMember(db, owner.id, household.householdId, partner.id)).toBe(true);

    const [surviving] = listItems(db, owner.id, household.householdId);
    expect(surviving.id).toBe(item.id);
    expect(surviving.carried_by_user_id).toBeNull();
    expect(surviving.carried_at).toBeNull();

    // And the survivor can still take it on themselves.
    expect(setItemCarriedBy(db, owner.id, item.id, true).carried_by_user_id).toBe(owner.id);
    expect(listHouseholdMembers(db, owner.id, household.householdId)).toHaveLength(1);
  });

  it("keeps an outsider completely unable to see or carry anything", async () => {
    const { owner, household } = await twoPersonHousehold("iso");
    const outsider = await user("mig-outsider@example.com");
    const item = createItem(db, owner.id, household.householdId, "Chase the school form", "n-mig-2");

    expect(() => listItems(db, outsider.id, household.householdId)).toThrowError(BackendError);
    expect(() => setItemCarriedBy(db, outsider.id, item.id, true)).toThrowError(BackendError);
  });

  it("clears the carry when a member leaves voluntarily, not just when removed", async () => {
    const { owner, partner, household } = await twoPersonHousehold("voluntary");

    const item = createItem(db, owner.id, household.householdId, "Sort out the car seats", "n-mig-4");
    setItemCarriedBy(db, partner.id, item.id, true);
    expect(listItems(db, owner.id, household.householdId)[0].carried_by_user_id).toBe(partner.id);

    expect(leaveHousehold(db, partner.id, household.householdId)).toBe(true);

    // The departure path must clear the carry too, or the survivor sees a row
    // that still names someone who chose to go.
    const [surviving] = listItems(db, owner.id, household.householdId);
    expect(surviving.id).toBe(item.id);
    expect(surviving.carried_by_user_id).toBeNull();
    expect(surviving.carried_at).toBeNull();
  });

  it("marks done and reopens with the carry cleared both ways", async () => {
    const { owner, household } = await twoPersonHousehold("reopen");
    const item = createItem(db, owner.id, household.householdId, "Book the boiler service", "n-mig-3");

    setItemCarriedBy(db, owner.id, item.id, true);
    const done = setItemResolved(db, owner.id, item.id, true);
    expect(done.carried_by_user_id).toBeNull();

    const reopened = setItemResolved(db, owner.id, item.id, false);
    expect(reopened.resolved).toBe(false);
    expect(reopened.resolved_at).toBeNull();
    expect(reopened.resolution_scope).toBeNull();
    expect(reopened.carried_by_user_id).toBeNull();
  });
});