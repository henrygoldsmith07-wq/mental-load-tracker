import { randomUUID } from "node:crypto";
import type { Database } from "./db";
import { assert } from "./errors";
import { recordEvent } from "./audit";
import { requireMember } from "./membership";
import { recordProductSignal } from "./signals";
import { isResolutionScope } from "../attribution.mjs";

/**
 * Captures and the mark that one is done.
 *
 * Two things live here that are easy to conflate and must not be:
 *
 *   `resolved_by*`      who MARKED it done
 *   `resolution_scope`   who actually DID it, if the household said so
 *
 * `resolution_scope` is optional and relative to whoever marked the item done.
 * It is never an owner, an assignee or a deadline — see src/lib/attribution.mjs.
 */

type ItemRow = {
  id: string;
  household_id: string;
  text: string;
  noticed_by: string;
  noticed_by_color: string;
  created_by: string | null;
  client_nonce: string | null;
  created_at: string;
  resolved: number;
  resolved_by: string | null;
  resolved_by_user_id: string | null;
  resolved_at: string | null;
  resolution_scope: string | null;
  carried_by_user_id: string | null;
  carried_at: string | null;
};

export type SerializedItem = Omit<ItemRow, "resolved"> & { resolved: boolean };

function serializeItem(row: ItemRow): SerializedItem {
  return { ...row, resolved: row.resolved === 1 };
}

export function listItems(db: Database, userId: string, householdId: string) {
  requireMember(db, householdId, userId);
  return (db.prepare("SELECT * FROM items WHERE household_id = ? ORDER BY created_at DESC, id DESC")
    .all(householdId) as ItemRow[]).map(serializeItem);
}

/**
 * Create a capture.
 *
 * A client nonce makes an offline retry idempotent: replaying the same nonce
 * returns the original row instead of creating a second capture, and a nonce
 * reused against a different household is rejected rather than silently
 * moving the capture.
 */
export function createItem(
  db: Database,
  userId: string,
  householdId: string,
  textInput: unknown,
  nonceInput: unknown,
) {
  const member = requireMember(db, householdId, userId);
  assert(
    typeof textInput === "string" && textInput.trim().length >= 1 && textInput.trim().length <= 280,
    400,
    "invalid_item",
    "Item text must be between 1 and 280 characters",
  );
  assert(
    nonceInput === null ||
      nonceInput === undefined ||
      (typeof nonceInput === "string" && nonceInput.length <= 100),
    400,
    "invalid_nonce",
    "Client nonce is invalid",
  );

  if (typeof nonceInput === "string") {
    const existing = db.prepare("SELECT * FROM items WHERE created_by = ? AND client_nonce = ?")
      .get(userId, nonceInput) as ItemRow | undefined;
    if (existing) {
      assert(
        existing.household_id === householdId,
        409,
        "nonce_mismatch",
        "Retry did not match the original item",
      );
      return serializeItem(existing);
    }
  }

  const recent = db.prepare("SELECT COUNT(*) AS count FROM items WHERE created_by = ? AND created_at > ?")
    .get(userId, new Date(Date.now() - 60_000).toISOString()) as { count: number };
  assert(Number(recent.count) < 30, 429, "rate_limited", "Rate limit exceeded: too many items created");

  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO items
    (id, household_id, text, noticed_by, noticed_by_color, created_by, client_nonce, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id,
      householdId,
      textInput.trim(),
      member.display_name,
      member.color,
      userId,
      nonceInput ?? null,
      now,
    );
  // Signal only that a capture happened — never what it said. The first
  // capture of a household is what onboarding is judged on.
  const prior = db
    .prepare("SELECT COUNT(*) AS count FROM items WHERE household_id = ? AND id <> ?")
    .get(householdId, id) as { count: number };
  recordProductSignal(db, {
    householdId,
    name: prior.count === 0 ? "first_capture" : "capture_created",
    userId,
  });
  return serializeItem(db.prepare("SELECT * FROM items WHERE id = ?").get(id) as ItemRow);
}

/**
 * Mark an item done, or reopen it.
 *
 * Reopening clears the attribution: a scope recorded for a previous resolution
 * must not silently survive onto a different one.
 *
 * Marking done also clears any carry. Carrying is a statement about the
 * present tense ("this is on me now"), so once the item is closed there is
 * nothing left to carry, and a stale carrier on a finished item would read as
 * "this person is still doing it" when in fact they are not.
 */
export function setItemResolved(
  db: Database,
  userId: string,
  itemId: string,
  resolvedInput: unknown,
) {
  assert(typeof resolvedInput === "boolean", 400, "invalid_resolved", "Resolved must be a boolean");
  const item = db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow | undefined;
  assert(item, 404, "item_not_found", "Item not found");
  const member = requireMember(db, item.household_id, userId);
  db.prepare(`UPDATE items
      SET resolved = ?, resolved_by = ?, resolved_by_user_id = ?, resolved_at = ?, resolution_scope = NULL,
          carried_by_user_id = NULL, carried_at = NULL
    WHERE id = ?`)
    .run(
      resolvedInput ? 1 : 0,
      resolvedInput ? member.display_name : null,
      resolvedInput ? userId : null,
      resolvedInput ? new Date().toISOString() : null,
      itemId,
    );
  if (resolvedInput) {
    recordProductSignal(db, {
      householdId: item.household_id,
      name: "capture_resolved",
      userId,
    });
  }
  return serializeItem(db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow);
}

/**
 * Record who actually did the work, in the household's own words.
 *
 * Separate from marking something done on purpose: the common case is a
 * one-tap "done", and asking about attribution every time would be exactly
 * the friction that turns a shared memory tool into a chore rota. It is
 * therefore offered afterwards, and always optional.
 */
export function setItemResolutionScope(
  db: Database,
  userId: string,
  itemId: string,
  scopeInput: unknown,
) {
  const item = db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow | undefined;
  assert(item, 404, "item_not_found", "Item not found");
  requireMember(db, item.household_id, userId);
  assert(item.resolved === 1, 409, "item_not_resolved", "Mark the item done first");
  assert(
    isResolutionScope(scopeInput),
    400,
    "invalid_resolution_scope",
    "Attribution must be one of: me, partner, together, unsure",
  );
  db.prepare("UPDATE items SET resolution_scope = ? WHERE id = ?").run(
    scopeInput as string,
    itemId,
  );
  // The single product question "is attribution used at all?" — recorded as a
  // count with the acting seat, never as which answer was chosen.
  recordProductSignal(db, {
    householdId: item.household_id,
    name: "attribution_used",
    userId,
  });
  return serializeItem(db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow);
}

/** Remove an attribution without changing the done state. */
export function clearItemResolutionScope(
  db: Database,
  userId: string,
  itemId: string,
) {
  const item = db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow | undefined;
  assert(item, 404, "item_not_found", "Item not found");
  requireMember(db, item.household_id, userId);
  db.prepare("UPDATE items SET resolution_scope = NULL WHERE id = ?").run(itemId);
  return serializeItem(db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow);
}

/**
 * Take an open item on, or put it back down. Self-declared, always.
 *
 * This is the only writer of `carried_by_user_id` in the entire codebase, and
 * it takes no user id, no target, and no due date: the carrier is always the
 * signed-in member and the "when" is now. There is deliberately no sibling
 * operation that accepts someone else's id, which is what makes a rota or a
 * chore chart impossible rather than merely discouraged — nobody, anywhere,
 * can put a job on another person through this API.
 *
 * Marking an item done clears the carry (see `setItemResolved`), and a
 * finished item cannot be carried, so "carrying" can never survive into a
 * state where it would misrepresent who is currently doing something.
 */
export function setItemCarriedBy(
  db: Database,
  userId: string,
  itemId: string,
  carryingInput: unknown,
) {
  assert(
    typeof carryingInput === "boolean",
    400,
    "invalid_carry",
    "Carrying must be a boolean",
  );
  const item = db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow | undefined;
  assert(item, 404, "item_not_found", "Item not found");
  requireMember(db, item.household_id, userId);
  assert(
    !item.resolved,
    409,
    "item_already_resolved",
    "Only an open item can be carried",
  );

  if (carryingInput) {
    db.prepare(
      "UPDATE items SET carried_by_user_id = ?, carried_at = ? WHERE id = ?",
    ).run(userId, new Date().toISOString(), itemId);
    // Only the fact that carrying is used at all. Never whose, never about what:
    // a per-person count of this would turn the column into a fairness meter,
    // which is precisely what this feature must not become.
    recordProductSignal(db, {
      householdId: item.household_id,
      name: "item_carried",
      userId,
    });
  } else {
    db.prepare(
      "UPDATE items SET carried_by_user_id = NULL, carried_at = NULL WHERE id = ?",
    ).run(itemId);
  }

  return serializeItem(db.prepare("SELECT * FROM items WHERE id = ?").get(itemId) as ItemRow);
}

export { recordEvent };
