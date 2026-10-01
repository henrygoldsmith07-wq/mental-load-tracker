import type { Database } from "./db";
import { requireOwner } from "./membership";
import { listDeletionEventsForUser, type AuditEvent, type DeletionEvent } from "./audit";

/**
 * Reading the audit trail. Writing lives in audit.ts.
 *
 * Owner-only, because a member can see their own captures but has no business
 * seeing the account-level activity log of the household.
 */

export function listAuditEvents(db: Database, userId: string, householdId: string): AuditEvent[] {
  requireOwner(db, householdId, userId);
  return (
    db.prepare("SELECT * FROM household_audit_events WHERE household_id = ? ORDER BY created_at DESC")
      .all(householdId) as Array<Omit<AuditEvent, "detail"> & { detail: string }>
  ).map((row) => ({ ...row, detail: JSON.parse(row.detail) as Record<string, string> }));
}

/**
 * Household-scoped audit history for the owner, plus the deletion records that
 * outlive a household the owner removed. Deleted-household entries carry no
 * household id, so they are surfaced separately and for display only.
 */
export function listHouseholdHistory(
  db: Database,
  userId: string,
  householdId: string,
) {
  const events = listAuditEvents(db, userId, householdId);
  const deletions: DeletionEvent[] = listDeletionEventsForUser(db, userId).filter(
    (event) => event.household_id !== householdId,
  );
  return { events, deletions };
}

export type { AuditEvent, DeletionEvent };
