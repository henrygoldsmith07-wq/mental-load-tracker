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
  /**
   * Set when the person who captured this withdrew it. The row is kept — the
   * record of what was noticed is not rewritten — but every derived surface
   * filters it out, so it stops counting towards load, rhythm or the review.
   * Only the original capturer can set or clear this.
   */
  retracted_at: string | null;
  retracted_by_user_id: string | null;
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

/**
 * Identity colors, with names.
 *
 * The names are part of the accessibility contract, not decoration: the picker
 * announced `Choose color #6366f1`, so a screen-reader user was read a hex
 * code and given no idea which swatch it referred to. Keeping the name beside
 * the hex here means the two cannot drift apart.
 */
export const IDENTITY_COLORS = [
  { hex: "#6366f1", name: "indigo" },
  { hex: "#ec4899", name: "pink" },
  { hex: "#0ea5e9", name: "sky blue" },
  { hex: "#f59e0b", name: "amber" },
  { hex: "#10b981", name: "emerald" },
  { hex: "#ef4444", name: "red" },
] as const;

/** Just the hex values, for callers that only store the colour. */
export const IDENTITY_COLOR_HEXES = IDENTITY_COLORS.map((c) => c.hex);
