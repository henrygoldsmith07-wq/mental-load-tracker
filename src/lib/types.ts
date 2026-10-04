export type Item = {
  id: string;
  household_id: string;
  text: string;
  noticed_by: string;
  noticed_by_color: string;
  created_by: string | null;
  created_at: string;
  resolved: boolean;
  /** Who MARKED it done. Not the same thing as who did the work. */
  resolved_by: string | null;
  resolved_by_user_id: string | null;
  resolved_at: string | null;
  /**
   * Who actually did the work, in the household's own words, relative to
   * whoever marked it done. null means "not said" — the default, and a state
   * the product is entirely usable in.
   */
  resolution_scope: "me" | "partner" | "together" | "unsure" | null;
  /**
   * Who has said THEY are carrying this right now — always self-declared,
   * never assigned. null means nobody has taken it on, which is the default
   * and a perfectly ordinary state. Cleared when the item is marked done,
   * because carrying is a statement about the present tense.
   */
  carried_by_user_id: string | null;
  carried_at: string | null;
  client_nonce?: string | null;
  /** Set for optimistic local rows that have not been confirmed yet. */
  pending?: boolean;
};

export type HouseholdRole = "owner" | "member";

export type Membership = {
  household_id: string;
  household_name: string;
  user_id: string;
  role: HouseholdRole;
  display_name: string;
  color: string;
  created_at: string;
  updated_at: string;
};

export type HouseholdMember = {
  user_id: string;
  role: HouseholdRole;
  display_name: string;
  color: string;
  created_at: string;
  updated_at: string;
};

export type HouseholdAuditEvent = {
  id: string;
  household_id: string;
  actor_user_id: string | null;
  action: string;
  target_user_id: string | null;
  detail: Record<string, string>;
  created_at: string;
};

export type HouseholdInvitation = {
  invitation_id: string;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
};

export type Profile = {
  name: string;
  color: string;
};

export const IDENTITY_COLORS = [
  "#6366f1", // indigo
  "#ec4899", // pink
  "#0ea5e9", // sky
  "#f59e0b", // amber
  "#10b981", // emerald
  "#ef4444", // red
] as const;
