/**
 * Study identity (noticed-review-v4).
 *
 * Household arm is HOUSEHOLD-AUTHORITATIVE: it lives in the shared backend
 * and is written once, so every partner/device in
 * the household reads the same immutable arm. No per-browser randomisation.
 *
 * Participant identity is device-local and personal: each partner receives
 * their own participantStudyId bound to the household's study id. Partners
 * never share participant ids. Both id kinds are opaque UUIDs — the only
 * fields permitted as pseudonymous join keys in research exports.
 */

import { STUDY_VERSION } from "./study.mjs";

const PARTICIPANT_KEY = "noticed.study-participant.v4";

function readAll(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(PARTICIPANT_KEY) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(storage, all) {
  try {
    storage.setItem(KEY_SAFE(), JSON.stringify(all));
  } catch {
    // Storage unavailable — study mode is optional by design.
  }
}

function KEY_SAFE() {
  return PARTICIPANT_KEY;
}

function uuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/**
 * Read/create the household assignment through the authoritative backend.
 * The authenticated endpoint inserts-if-absent under a database transaction,
 * so the first call fixes the household arm forever and
 * every later caller (any partner, any device) reads the same row.
 */
export async function getOrCreateHouseholdAssignment(householdId) {
  const response = await fetch(`/api/households/${encodeURIComponent(householdId)}/study`, {
    method: "POST",
    credentials: "same-origin",
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload?.error?.message || "Could not enrol household");
  const data = payload.data;
  return {
    householdStudyId: data.household_study_id,
    arm: data.arm,
    assignedAt: data.assigned_at,
    studyVersion: data.study_version,
  };
}

/**
 * This person's own membership in an enrolled household: one stable
 * participantStudyId per participant, never shared between partners.
 */
export function getParticipantMembership(
  storage,
  { householdStudyId },
  now = new Date(),
) {
  const all = readAll(storage);
  let membership = Object.values(all).find(
    (m) => m.householdStudyId === householdStudyId,
  );
  if (!membership) {
    membership = {
      participantStudyId: uuid(),
      householdStudyId,
      enrolledAt: new Date(now).toISOString(),
      studyVersion: STUDY_VERSION,
    };
    all[membership.participantStudyId] = membership;
    writeAll(storage, all);
  }
  const { participantStudyId, householdStudyId: hsId, enrolledAt } = membership;
  return { participantStudyId, householdStudyId: hsId, enrolledAt };
}


/**
 * Remove this device's participant identity when consent is withdrawn.
 * The household assignment remains immutable on the backend.
 *
 * @param {any} storage
 * @param {string | null} [householdStudyId] omit or pass null to forget every
 *   local participant identity
 */
export function forgetParticipantMembership(storage, householdStudyId = null) {
  const all = readAll(storage);
  let changed = false;
  for (const [participantId, membership] of Object.entries(all)) {
    if (!householdStudyId || membership?.householdStudyId === householdStudyId) {
      delete all[participantId];
      changed = true;
    }
  }
  if (!changed) return;
  try {
    if (Object.keys(all).length === 0 && typeof storage.removeItem === "function") {
      storage.removeItem(PARTICIPANT_KEY);
    } else {
      writeAll(storage, all);
    }
  } catch {
    // Storage unavailable — study mode is optional by design.
  }
}
