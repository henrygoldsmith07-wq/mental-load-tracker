/**
 * Responsibility-level carrying: "this standing thing is on me".
 *
 * Item-level carrying answers "am I holding this specific thing right now".
 * That is not the same question as "do I have groceries", and most of what a
 * household actually carries is the second kind: a responsibility that comes
 * back every week. Without somewhere to record that, every new "buy milk" row
 * arrived with nobody on it and the household could never see continuity even
 * after they had agreed it.
 *
 * The guarantee that keeps this a Noticed feature rather than a rota lives in
 * the signature below:
 *
 *   setResponsibilityCarried(db, userId, householdId, label, carryingInput)
 *
 * There is no target. The caller is always the carrier — nobody, anywhere in
 * this codebase, can put a responsibility on another member. No "transfer", no
 * "assign", no "this is now yours". If you ever find yourself adding a
 * parameter that names somebody else, the product has stopped being about
 * noticing a load and started being about administering one, and it becomes a
 * thing one person can use against the other. See src/lib/responsibilities.mjs.
 *
 * The label is the rhythm engine's own `representativeLabel`, and lookups go
 * through `sameResponsibility`, so "is this the same responsibility?" is
 * answered by exactly one function in the codebase.
 */

import { randomUUID } from "node:crypto";
import type { Database } from "./db";
import { assert } from "./errors";
import { requireMember } from "./membership";
import { recordProductSignal } from "./signals";
import { isRecognisableText, sameResponsibility } from "../rhythm.mjs";

export type ResponsibilityCarryRow = {
  id: string;
  household_id: string;
  label: string;
  carried_by_user_id: string;
  carried_at: string;
  created_at: string;
};

export type SerializedResponsibilityCarry = {
  id: string;
  household_id: string;
  label: string;
  carried_by_user_id: string;
  carried_at: string;
};

/** A label long enough to be a responsibility, short enough not to be a diary entry. */
const MAX_LABEL_LENGTH = 120;

/**
 * Every responsibility carry in a household, newest first.
 *
 * Scoped by household id AND re-checked with `requireMember`, so a guessed
 * household id from another household gets the same 404 it would get anywhere
 * else rather than an empty list that confirms the id exists.
 */
export function listResponsibilityCarries(
  db: Database,
  userId: string,
  householdId: string,
): SerializedResponsibilityCarry[] {
  requireMember(db, householdId, userId);
  const rows = db
    .prepare(
      `SELECT id, household_id, label, carried_by_user_id, carried_at
         FROM responsibility_carries
        WHERE household_id = ?
        ORDER BY carried_at DESC`,
    )
    .all(householdId) as ResponsibilityCarryRow[];
  return rows.map(serializeCarry);
}

function serializeCarry(row: ResponsibilityCarryRow): SerializedResponsibilityCarry {
  return {
    id: row.id,
    household_id: row.household_id,
    label: row.label,
    carried_by_user_id: row.carried_by_user_id,
    carried_at: row.carried_at,
  };
}

/**
 * Say "this responsibility is on me", or take it back.
 *
 * SELF-DECLARED AND ONLY SELF-DECLARED — see the module header. The signature
 * has no slot for another member, and that is the whole permission model.
 *
 * Reversible by the same person for the same reason item retraction is: a
 * change of mind is not a judgement, and making it need a second correction
 * would be its own small load.
 */
export function setResponsibilityCarried(
  db: Database,
  userId: string,
  householdId: string,
  labelInput: unknown,
  carryingInput: unknown,
): SerializedResponsibilityCarry | null {
  assert(
    typeof carryingInput === "boolean",
    400,
    "invalid_carry",
    "Carrying must be a boolean",
  );
  requireMember(db, householdId, userId);

  const label = typeof labelInput === "string" ? labelInput.trim() : "";
  assert(label.length > 0, 400, "invalid_responsibility", "A responsibility needs a name");
  assert(
    label.length <= MAX_LABEL_LENGTH,
    400,
    "invalid_responsibility",
    "That is too long to be a responsibility",
  );
  // Reuse the rhythm engine's own recognisability test so a carry cannot be
  // recorded against punctuation or a bare stop-word. One definition of "this
  // is a thing the matcher can reason about" for the whole codebase.
  assert(
    isRecognisableText(label),
    400,
    "invalid_responsibility",
    "That is not enough to name a responsibility",
  );

  // Match through the rhythm engine's own matcher, not string equality. The
  // household's phrasing drifts ("Groceries" vs "Grocery shopping"), and every
  // other surface treats those as one responsibility; an exact lookup let two
  // partners hold the same responsibility under two labels, and made a
  // release under a different phrasing a silent no-op. An exact
  // case-insensitive match wins if legacy rows ever left two phrasings.
  const carries = db
    .prepare(
      `SELECT id, household_id, label, carried_by_user_id, carried_at, created_at
         FROM responsibility_carries
        WHERE household_id = ?
        ORDER BY created_at ASC, id ASC`,
    )
    .all(householdId) as ResponsibilityCarryRow[];
  const existing =
    carries.find((carry) => carry.label.toLowerCase() === label.toLowerCase()) ??
    carries.find((carry) => sameResponsibility(carry.label, label));

  if (!carryingInput) {
    if (!existing) return null;
    // Only the person who put themselves there can take themselves off it.
    assert(
      existing.carried_by_user_id === userId,
      403,
      "not_the_carrier",
      "Only the person carrying this can put it down",
    );
    db.prepare("DELETE FROM responsibility_carries WHERE id = ?").run(existing.id);
    return null;
  }

  const now = new Date().toISOString();
  let row: ResponsibilityCarryRow;
  if (existing) {
    assert(
      existing.carried_by_user_id === userId,
      409,
      "responsibility_already_carried",
      "Someone else has said they have this",
    );
    db.prepare("UPDATE responsibility_carries SET carried_at = ? WHERE id = ?").run(now, existing.id);
    row = { ...existing, carried_at: now };
  } else {
    const id = randomUUID();
    db.prepare(
      `INSERT INTO responsibility_carries
         (id, household_id, label, carried_by_user_id, carried_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, householdId, label, userId, now, now);
    row = {
      id,
      household_id: householdId,
      label,
      carried_by_user_id: userId,
      carried_at: now,
      created_at: now,
    };
    // The same deliberately minimal signal as item carrying: that the feature
    // is used at all. Never whose, never what, never how often per person —
    // a per-person count here would turn continuity into a fairness meter,
    // which is the one thing this column must never become.
    recordProductSignal(db, {
      householdId,
      name: "responsibility_carried",
      userId,
    });
  }

  return serializeCarry(row);
}
