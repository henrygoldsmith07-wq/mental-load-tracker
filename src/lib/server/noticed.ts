/**
 * The service layer's public surface.
 *
 * The work lives in focused domain modules so boundaries are visible and each
 * can be reasoned about on its own:
 *
 *   auth.ts         accounts, credentials, sessions, account deletion
 *   households.ts   creation, membership, ownership, removal
 *   invitations.ts  one-time hashed household invitations
 *   items.ts        captures, the done mark, optional attribution, and the
 *                   self-declared carry
 *   audit.ts        writing the trail and the records that outlive a household
 *   auditLog.ts     reading the trail
 *   study.ts        household-consistent immutable study assignment
 *   membership.ts   the shared authorization helpers every module calls
 *   validation.ts   input rules, written once
 *   recovery.ts     password recovery, structured and gated off
 *
 * This file re-exports them so existing imports keep working. New code should
 * import the specific module it needs rather than this barrel.
 */

export {
  registerUser,
  verifyPassword,
  createSession,
  authenticateSession,
  revokeSession,
  changePassword,
  deleteAccount,
  sha256,
  SESSION_DAYS,
  type PublicUser,
} from "./auth";

export {
  listMemberships,
  listHouseholdMembers,
  createHousehold,
  claimLegacyHousehold,
  removeMember,
  transferOwnership,
  leaveHousehold,
  deleteHousehold,
  accountDeletionRequirements,
  findMembershipForUser,
  requireSingleHouseholdMembership,
  updateMembershipProfile,
  renameHousehold,
} from "./households";

export {
  createInvitation,
  listInvitations,
  revokeInvitation,
  acceptInvitation,
  INVITATION_TTL_MS,
} from "./invitations";

export {
  listItems,
  createItem,
  setItemResolved,
  setItemResolutionScope,
  clearItemResolutionScope,
  setItemCarriedBy,
  setItemRetracted,
  type SerializedItem,
} from "./items";

export { recordEvent, recordDeletionEvent, listDeletionEventsForUser } from "./audit";
export { listAuditEvents, listHouseholdHistory } from "./auditLog";
export type { AuditEvent, DeletionEvent } from "./audit";

export {
  enrollStudy,
  readStudyAssignment,
  STUDY_VERSION,
  type HouseholdAssignment,
} from "./study";

export {
  requireMember,
  requireOwner,
  membershipRow,
  countHouseholdMembers,
  countMembershipsForUser,
  HOUSEHOLD_MAX_MEMBERS,
  type MembershipRow,
} from "./membership";

export {
  requestPasswordRecovery,
  completePasswordRecovery,
  recoveryEnabled,
  configureRecoveryTransport,
  RECOVERY_TTL_MS,
} from "./recovery";
