/**
 * Study identity (noticed-review-v4).
 *
 * Household arm is HOUSEHOLD-AUTHORITATIVE: it lives in a shared Supabase
 * table written once by a SECURITY DEFINER RPC, so every partner/device in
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
 * The SECURITY DEFINER RPC `enroll_household_study` inserts-if-absent under
 * row-level security, so the first call fixes the household arm forever and
 * every later caller (any partner, any device) reads the same row.
 */
export async function getOrCreateHouseholdAssignment(supabase, householdId) {
  const { data, error } = await supabase.rpc("enroll_household_study", {
    p_household_id: householdId,
  });
  if (error) throw new Error(error.message);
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

/** Remove this device's personal participant record when leaving the study. */
export function forgetParticipantMembership(storage) {
  try {
    storage.removeItem(PARTICIPANT_KEY);
  } catch {
    // Nothing durable to remove.
  }
}
