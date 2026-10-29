/**
 * Hand-written declarations for `studyEnrolment.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single
 * implementation rather than two hand-maintained descriptions of it.
 *
 * Study identity (noticed-review-v4). Household arm is HOUSEHOLD-AUTHORITATIVE:
 * it lives in the shared backend and is written once. Participant identity is
 * device-local and personal: one participantStudyId per partner, never shared.
 */

/** The household's immutable assignment, as the server stores and returns it. */
export type HouseholdAssignment = {
  householdStudyId: string;
  arm: "insight" | "control";
  assignedAt: string;
  studyVersion: string;
};

/** One person's device-local participation in one enrolled household. */
export type ParticipantMembership = {
  participantStudyId: string;
  householdStudyId: string;
  enrolledAt: string;
};

/**
 * Read/create the household assignment through the authoritative backend.
 * The authenticated endpoint inserts-if-absent, so the first call fixes the
 * household arm forever and every later caller (any partner, any device)
 * reads the same row.
 */
export function getOrCreateHouseholdAssignment(householdId: string): Promise<HouseholdAssignment>;

/**
 * This person's own membership in an enrolled household: one stable
 * participantStudyId per participant, never shared between partners.
 */
export function getParticipantMembership(
  storage: Pick<Storage, "getItem" | "setItem">,
  assignment: { householdStudyId: string },
  now?: Date,
): ParticipantMembership;

/**
 * Remove this device's participant identity when consent is withdrawn. The
 * household assignment remains immutable on the backend. Omit or pass null to
 * forget every local participant identity.
 */
export function forgetParticipantMembership(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  householdStudyId?: string | null,
): void;
