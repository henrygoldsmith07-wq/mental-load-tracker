/**
 * Study identity (noticed-review-v4).
 *
 * The household intervention only becomes active after both members explicitly
 * opt in. Consent is recorded per authenticated household member on the local
 * backend; the immutable study arm is created once the two-person household is
 * fully consented. Participant identity remains device-local and pseudonymous.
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
    storage.setItem(PARTICIPANT_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable — study mode is optional by design.
  }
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

function normalizeStatus(data) {
  const assignment = data?.assignment;
  return {
    active: Boolean(data?.active),
    awaitingPartner: Boolean(data?.awaitingPartner),
    memberCount: Number(data?.memberCount ?? 0),
    consentedCount: Number(data?.consentedCount ?? 0),
    assignment: assignment
      ? {
          householdStudyId: assignment.household_study_id,
          arm: assignment.arm,
          assignedAt: assignment.assigned_at,
          studyVersion: assignment.study_version,
        }
      : null,
  };
}

async function statusRequest(householdId, init) {
  const response = await fetch(
    `/api/households/${encodeURIComponent(householdId)}/study`,
    { credentials: "same-origin", ...init },
  );
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.error?.message || "Could not update research mode");
  }
  return normalizeStatus(payload?.data);
}

export function getHouseholdStudyStatus(householdId) {
  return statusRequest(householdId, { method: "GET" });
}

export function setHouseholdStudyConsent(householdId, consent) {
  return statusRequest(householdId, { method: consent ? "POST" : "DELETE" });
}

/**
 * This person's own membership in an enrolled household: one stable
 * participantStudyId per participant-device, never shared between partners.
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
 * Remove this device's participant identity when the user withdraws locally.
 * The backend keeps the immutable historical assignment, but the household
 * intervention is inactive whenever either member is no longer consented.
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
