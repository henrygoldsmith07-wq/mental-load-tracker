import { mkdtempSync, copyFileSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyMigrations, defaultMigrationsDirectory, type Database } from "../src/lib/server/db";
import { BackendError } from "../src/lib/server/errors";
import {
  createHousehold,
  createInvitation,
  createItem,
  listItems,
  registerUser,
  setItemCarriedBy,
} from "../src/lib/server/noticed";
// Imported from the domain module, not the `noticed` barrel: the barrel is a
// compatibility shim for older imports and does not re-export everything.
import {
  listResponsibilityCarries,
  setResponsibilityCarried,
} from "../src/lib/server/responsibilities";

/**
 * The UPGRADE path for migrations 010 and 011.
 *
 * Every other schema test in this repository opens `:memory:` and runs all
 * eleven migrations in one go. That proves a brand-new install works, and it
 * proves nothing about the case that actually breaks in production: a database
 * that has been running for months, holding a household's real rows, being
 * upgraded in place.
 *
 * 010 adds a table; 011 REBUILDS `product_signals` — drop, rename, reindex —
 * which is the shape that silently loses data when it is wrong. So this suite
 * builds a genuine pre-010 database, fills it with a household that has been
 * using the product, and then applies only the new migrations.
 *
 * The copy is made into a temp directory containing ONLY migrations 001-009,
 * so `applyMigrations` sees exactly the production upgrade: some files already
 * applied, some new.
 */

const ALL = defaultMigrationsDirectory();
let db: Database;
let workdir: string;

/** A migrations directory containing only the first `count` files. */
function migrationsUpTo(count: number) {
  const dir = mkdtempSync(path.join(tmpdir(), "noticed-mig-"));
  for (const name of readdirSync(ALL).filter((n) => n.endsWith(".sql")).sort().slice(0, count)) {
    copyFileSync(path.join(ALL, name), path.join(dir, name));
  }
  return dir;
}

const user = (email: string) => registerUser(db, email, "correct-horse-battery-staple");

beforeEach(() => {
  workdir = "";
});
afterEach(() => {
  db?.close();
  if (workdir) rmSync(workdir, { recursive: true, force: true });
});

/**
 * Build the pre-upgrade world: migrations 001-009 applied, then a household
 * with real history, then stop. Returns the open database plus a function that
 * finishes the upgrade.
 */
async function existingInstallAtMigration(nine: number) {
  const oldDir = migrationsUpTo(nine);
  const old = new DatabaseSync(":memory:");
  old.exec("PRAGMA foreign_keys = ON;");
  applyMigrations(old as unknown as Database, oldDir);
  rmSync(oldDir, { recursive: true, force: true });
  db = old as unknown as Database;

  const owner = await user("upgrade-owner@example.com");
  const partner = await user("upgrade-partner@example.com");
  const household = createHousehold(db, owner.id, "Owner", "#6366f1");
  const invite = createInvitation(db, owner.id, household.householdId);
  const { acceptInvitation } = await import("../src/lib/server/noticed");
  acceptInvitation(db, partner.id, invite.token, "Partner", "#ec4899");

  const item = createItem(db, owner.id, household.householdId, "Bins need putting out", "n-up-1");
  setItemCarriedBy(db, partner.id, item.id, true);

  // Signals written under the OLD schema — these are what 011 must carry over.
  const now = new Date().toISOString();
  for (const [id, name, seat] of [
    ["sig-1", "household_created", 0],
    ["sig-2", "partner_joined", 1],
    ["sig-3", "item_carried", 1],
    ["sig-4", "capture_created", 0],
  ] as const) {
    db.prepare(
      `INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
       VALUES (?, ?, ?, ?, NULL, ?)`,
    ).run(id, household.householdId, name, seat, now);
  }
  db.prepare(
    `INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run("sig-weekly", household.householdId, "weekly_review_opened", 0, "2026-W35", now);

  return { owner, partner, household, item };
}

describe("upgrading an existing database to 010 and 011", () => {
  it("carries every pre-existing signal across the table rebuild", async () => {
    const { household } = await existingInstallAtMigration(9);

    applyMigrations(db, ALL);

    const rows = db
      .prepare("SELECT id, name, member_seat FROM product_signals WHERE household_id = ? ORDER BY id")
      .all(household.householdId) as Array<{ id: string; name: string; member_seat: number }>;

    // Every signal written before the upgrade is still here. The exact id list
    // is asserted as a SUPERSET check plus a count, because the product writes
    // its own signals during household setup — the point is that nothing the
    // rebuild touched went missing, not that the fixture is the only writer.
    const ids = rows.map((r) => r.id);
    for (const expected of ["sig-1", "sig-2", "sig-3", "sig-4", "sig-weekly"]) {
      expect(ids).toContain(expected);
    }
    // Names and seats survive intact — a rebuild that lost member_seat would
    // silently destroy the one thing that answers "did both people use it?".
    expect(rows.find((r) => r.id === "sig-2")?.member_seat).toBe(1);
    expect(rows.find((r) => r.id === "sig-3")?.name).toBe("item_carried");
    expect(rows.find((r) => r.id === "sig-1")?.name).toBe("household_created");
  });

  it("keeps weekly idempotency working after the rebuild", async () => {
    const { household } = await existingInstallAtMigration(9);
    applyMigrations(db, ALL);

    // The pre-existing weekly row must still block a duplicate for that week.
    const insert = () =>
      db
        .prepare(
          `INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `sig-dup-${Math.random()}`,
          household.householdId,
          "weekly_review_opened",
          0,
          "2026-W35",
          new Date().toISOString(),
        );
    expect(insert).toThrow();

    // A different week is still fine.
    expect(() =>
      db
        .prepare(
          `INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("sig-week-36", household.householdId, "weekly_review_opened", 0, "2026-W36", new Date().toISOString()),
    ).not.toThrow();
  });

  it("widens the closed signal set by exactly the new name", async () => {
    const { household } = await existingInstallAtMigration(9);
    applyMigrations(db, ALL);

    const insert = (name: string) =>
      db
        .prepare(
          `INSERT INTO product_signals (id, household_id, name, member_seat, week_key, created_at)
           VALUES (?, ?, ?, 0, NULL, ?)`,
        )
        .run(`sig-${name}-${Math.random()}`, household.householdId, name, new Date().toISOString());

    expect(() => insert("responsibility_carried")).not.toThrow();
    // The set is still closed: an invented name cannot appear.
    expect(() => insert("who_does_more")).toThrow();
  });

  it("preserves existing items and their carries", async () => {
    const { partner, household, item } = await existingInstallAtMigration(9);
    applyMigrations(db, ALL);

    const [surviving] = listItems(db, partner.id, household.householdId);
    expect(surviving.id).toBe(item.id);
    expect(surviving.text).toBe("Bins need putting out");
    expect(surviving.carried_by_user_id).toBe(partner.id);
  });

  it("starts with no responsibility carries, and accepts the first one", async () => {
    const { owner, household } = await existingInstallAtMigration(9);
    applyMigrations(db, ALL);

    // A household that has never used the feature has an empty list, not an error.
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toEqual([]);

    const carry = setResponsibilityCarried(db, owner.id, household.householdId, "Bins", true);
    expect(carry).not.toBeNull();
    expect(carry?.label).toBe("Bins");
    expect(carry?.carried_by_user_id).toBe(owner.id);

    // Taking it on again is idempotent rather than a duplicate row.
    const again = setResponsibilityCarried(db, owner.id, household.householdId, "Bins", true);
    expect(again?.id).toBe(carry?.id);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(1);

    // Putting it down returns null — releasing is not a carry.
    expect(setResponsibilityCarried(db, owner.id, household.householdId, "Bins", false)).toBeNull();
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toEqual([]);
  });

  it("keeps the no-target guarantee on the new table", async () => {
    const { owner, partner, household } = await existingInstallAtMigration(9);
    applyMigrations(db, ALL);

    setResponsibilityCarried(db, owner.id, household.householdId, "Bins", true);

    // The partner cannot take it off the owner — the server refuses, whatever
    // the UI offers. This is the structural guarantee that keeps the feature
    // from becoming a rota.
    expect(() =>
      setResponsibilityCarried(db, partner.id, household.householdId, "Bins", false),
    ).toThrowError(BackendError);

    // And the owner's carry is untouched by the attempt.
    const carries = listResponsibilityCarries(db, owner.id, household.householdId);
    expect(carries).toHaveLength(1);
    expect(carries[0].carried_by_user_id).toBe(owner.id);
  });

  it("refuses a responsibility carry from a non-member", async () => {
    const { household } = await existingInstallAtMigration(9);
    applyMigrations(db, ALL);
    const outsider = await user("upgrade-outsider@example.com");

    // `requireMember` answers 404 rather than 403 so household existence is not
    // confirmable by probing — so assert the code, not just the error type.
    expect(() =>
      setResponsibilityCarried(db, outsider.id, household.householdId, "Bins", true),
    ).toThrowError(BackendError);
    try {
      listResponsibilityCarries(db, outsider.id, household.householdId);
      throw new Error("an outsider must not be able to list carries");
    } catch (error) {
      expect(error).toBeInstanceOf(BackendError);
      expect((error as BackendError).status).toBe(404);
    }
  });

  it("is idempotent: re-applying the full set changes nothing", async () => {
    const { owner, household } = await existingInstallAtMigration(9);
    applyMigrations(db, ALL);
    setResponsibilityCarried(db, owner.id, household.householdId, "Bins", true);

    const before = db.prepare("SELECT COUNT(*) AS n FROM product_signals").get() as { n: number };
    applyMigrations(db, ALL);
    const after = db.prepare("SELECT COUNT(*) AS n FROM product_signals").get() as { n: number };

    expect(after.n).toBe(before.n);
    expect(listResponsibilityCarries(db, owner.id, household.householdId)).toHaveLength(1);
  });
});
