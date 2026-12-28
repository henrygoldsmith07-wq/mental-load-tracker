import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { registerUser } from "../src/lib/server/auth";
import { createHousehold } from "../src/lib/server/households";
import {
  createItem,
  setItemCarriedBy,
  setItemResolutionScope,
  setItemResolved,
} from "../src/lib/server/items";

let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.close();
});

function signalCount(name: string): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM product_signals WHERE name = ?").get(name) as { n: number }
  ).n;
}

describe("product signals follow state, not requests", () => {
  it("counts the attribution answer once per capture", async () => {
    const user = await registerUser(db, "owner@example.com", "correct-horse-battery-staple");
    const { householdId } = createHousehold(db, user.id, "Alex", "#6366f1");
    const item = createItem(db, user.id, householdId, "Book the boiler service", null);
    setItemResolved(db, user.id, item.id, true);

    setItemResolutionScope(db, user.id, item.id, "me");
    setItemResolutionScope(db, user.id, item.id, "me");
    expect(signalCount("attribution_used")).toBe(1);
  });

  it("counts a carry when it is taken on, not on every repeat", async () => {
    const user = await registerUser(db, "owner@example.com", "correct-horse-battery-staple");
    const { householdId } = createHousehold(db, user.id, "Alex", "#6366f1");
    const item = createItem(db, user.id, householdId, "Book the boiler service", null);

    setItemCarriedBy(db, user.id, item.id, true);
    setItemCarriedBy(db, user.id, item.id, true);
    expect(signalCount("item_carried")).toBe(1);

    setItemCarriedBy(db, user.id, item.id, false);
    setItemCarriedBy(db, user.id, item.id, true);
    expect(signalCount("item_carried")).toBe(2);
  });
});
