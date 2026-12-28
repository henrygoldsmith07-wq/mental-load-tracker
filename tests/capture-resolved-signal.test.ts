import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { registerUser } from "../src/lib/server/auth";
import { createHousehold } from "../src/lib/server/households";
import { createItem, setItemResolved } from "../src/lib/server/items";

let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.close();
});

function resolvedSignals(): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM product_signals WHERE name = 'capture_resolved'").get() as {
      n: number;
    }
  ).n;
}

describe("capture_resolved signals", () => {
  it("records one signal per resolution, not per request", async () => {
    const user = await registerUser(db, "owner@example.com", "correct-horse-battery-staple");
    const { householdId } = createHousehold(db, user.id, "Alex", "#6366f1");
    const item = createItem(db, user.id, householdId, "Book the boiler service", null);

    setItemResolved(db, user.id, item.id, true);
    setItemResolved(db, user.id, item.id, true);
    expect(resolvedSignals()).toBe(1);

    // Reopening clears the state, so the next resolution is a second one.
    setItemResolved(db, user.id, item.id, false);
    setItemResolved(db, user.id, item.id, true);
    expect(resolvedSignals()).toBe(2);
  });
});
