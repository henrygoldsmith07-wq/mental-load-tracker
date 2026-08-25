/**
 * Opt-in controlled-study enrolment (noticed-review-v3).
 *
 * Assignment is household-level so two partners in one household always see
 * the same review condition, and immutable: generated once, persisted
 * verbatim, never re-derived from code or re-randomised on load.
 *
 * Participation is explicit — nothing here runs unless the caller passes a
 * household that has been enrolled through consent. IDs are opaque random
 * UUIDs suitable as research join keys; they contain no household content.
 */

import { STUDY_VERSION } from "./study.mjs";

const KEY = "noticed.study-enrolment.v3";
export const ARMS = ["insight", "control"];

function readAll(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(storage, all) {
  try {
    storage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable — study mode is optional by design.
  }
}

function uuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Deterministic environments without WebCrypto (tests).
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Non-cryptographic local index hash: lets us find this household's
 *  assignment on this device without storing the raw household UUID. */
function refHash(householdId) {
  let h = 0x811c9dc5;
  const s = String(householdId ?? "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/**
 * Return the existing assignment for a household, or create one exactly
 * once. Arm is a single coin flip at enrolment time, persisted forever;
 * both partners sharing the household share the arm.
 */
export function getOrCreateAssignment(storage, householdId, now = new Date()) {
  const all = readAll(storage);
  const ref = refHash(householdId);
  const existing =
    Object.values(all).find((a) => a.householdRef === ref) ?? null;
  if (existing) return existing;

  const assignment = {
    studyParticipantId: uuid(),
    householdStudyId: uuid(),
    householdRef: ref,
    arm: ARMS[Math.floor(Math.random() * ARMS.length)],
    assignedAt: new Date(now).toISOString(),
    studyVersion: STUDY_VERSION,
    consentedAt: new Date(now).toISOString(),
  };
  all[assignment.householdStudyId] = assignment;
  writeAll(storage, all);
  return assignment;
}
