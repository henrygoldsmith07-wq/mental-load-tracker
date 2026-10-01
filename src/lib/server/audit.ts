import { randomUUID } from "node:crypto";
import type { Database } from "./db";
import { assert } from "./errors";
import { AUDIT_DETAIL_MAX } from "./validation";

/**
 * The household audit trail, and the records that have to outlive it.
 *
 * `household_audit_events` cascades with its household, so deleting a
 * household would erase the record of the deletion. `household_deletion_events`
 * (migration 002) is therefore keyed to the actor, not the household, so the
 * fact that a household was removed survives the removal.
 */

export type AuditEvent = {
  id: string;
  household_id: string;
  actor_user_id: string | null;
  action: string;
  target_user_id: string | null;
  detail: Record<string, string>;
  created_at: string;
};

export type DeletionEvent = {
  id: string;
  household_id: string;
  household_name: string | null;
  actor_user_id: string | null;
  reason: "deleted" | "owner_left";
  item_count: number;
  member_count: number;
  created_at: string;
};

/** Write one audit event. Detail is bounded so it cannot smuggle content in. */
export function recordEvent(
  db: Database,
  householdId: string,
  action: string,
  actorUserId: string | null,
  targetUserId: string | null = null,
  detail: Record<string, string> = {},
) {
  const encoded = JSON.stringify(detail);
  assert(
    Buffer.byteLength(encoded) <= AUDIT_DETAIL_MAX,
    400,
    "audit_detail_too_large",
    "Audit detail is too large",
  );
  db.prepare(`INSERT INTO household_audit_events
    (id, household_id, actor_user_id, action, target_user_id, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), householdId, actorUserId, action, targetUserId, encoded, new Date().toISOString());
}

/**
 * Record a household removal, counting what existed immediately before the
 * cascade so the surviving record is still meaningful. Call inside the same
 * transaction as the delete.
 */
export function recordDeletionEvent(
  db: Database,
  input: {
    householdId: string;
    householdName: string | null;
    actorUserId: string | null;
    reason: DeletionEvent["reason"];
  },
) {
  const items = db.prepare("SELECT COUNT(*) AS count FROM items WHERE household_id = ?")
    .get(input.householdId) as { count: number };
  const members = db.prepare("SELECT COUNT(*) AS count FROM household_memberships WHERE household_id = ?")
    .get(input.householdId) as { count: number };
  db.prepare(`INSERT INTO household_deletion_events
    (id, household_id, household_name, actor_user_id, reason, item_count, member_count, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      randomUUID(),
      input.householdId,
      input.householdName,
      input.actorUserId,
      input.reason,
      Number(items.count),
      Number(members.count),
      new Date().toISOString(),
    );
}

export function listDeletionEventsForUser(db: Database, userId: string): DeletionEvent[] {
  return db.prepare(`SELECT * FROM household_deletion_events
    WHERE actor_user_id = ? ORDER BY created_at DESC`)
    .all(userId) as DeletionEvent[];
}
