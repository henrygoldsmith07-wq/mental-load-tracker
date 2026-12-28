import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase, type Database } from "../src/lib/server/db";
import { registerUser } from "../src/lib/server/auth";
import { createHousehold } from "../src/lib/server/households";
import { createItem } from "../src/lib/server/items";
import { buildHouseholdExport } from "../src/lib/server/export";

let db: Database;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.close();
});

describe("household export", () => {
  it("is byte-identical for an unchanged household and changes when the record does", async () => {
    const user = await registerUser(db, "owner@example.com", "correct-horse-battery-staple");
    const { householdId } = createHousehold(db, user.id, "Alex", "#6366f1");
    createItem(db, user.id, householdId, "Book the boiler service", null);

    const first = buildHouseholdExport(db, user.id, householdId, "json");
    const second = buildHouseholdExport(db, user.id, householdId, "json");
    expect(second.body).toBe(first.body);

    createItem(db, user.id, householdId, "Call the dentist", null);
    const third = buildHouseholdExport(db, user.id, householdId, "json");
    expect(third.body).not.toBe(first.body);
  });
});
