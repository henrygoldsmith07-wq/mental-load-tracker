"use client";

/**
 * Who actually belongs to this household, from the server.
 *
 * Everything else in the product derives the household's people by scanning the
 * item record for `created_by` / `resolved_by_user_id`. That is fine as a source
 * of NAMES for copy, but it is wrong as a source of *who exists*: a partner who
 * has joined and not yet captured anything appears in no row, so the household
 * looks like a household of one.
 *
 * That mattered more than it sounds. `detectDrift` refuses to speak unless it is
 * given two members — deliberately, because "most of this landed on you" is an
 * accusation when there is nobody to be imbalanced towards. Fed a one-person
 * list derived from an empty item record, the product's headline insight —
 * "this keeps coming back and nobody has said whose it is" — could never fire
 * for exactly the households it was written for: the ones where one person does
 * all the noticing. The quieter partner's silence is the evidence, and the
 * derivation was reading that silence as absence.
 *
 * So membership comes from the membership table. The item-record scan stays as
 * a fallback for names, because it holds the freshest self-written spelling of
 * a partner's name, but it can no longer decide how many people there are.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { listHouseholdMembers } from "./household";
import type { HouseholdMember, Membership } from "./types";

const MEMBERS_REFRESH_MS = 30_000;

export type HouseholdPerson = {
  user_id: string;
  display_name: string;
  color: string;
  role: "owner" | "member";
};

export type HouseholdRoster = {
  /**
   * The server's answer to "who belongs here". Empty until the first request
   * settles; never invented from the item record.
   */
  members: HouseholdPerson[];
  /** True until the roster has been read once. */
  loading: boolean;
  /** True when the household has at least two people. The drift gate. */
  hasTwoPeople: boolean;
  error: string | null;
};

const EMPTY: HouseholdPerson[] = [];

export function useHouseholdMembers(membership: Membership | null): HouseholdRoster {
  const householdId = membership?.household_id ?? null;
  const [members, setMembers] = useState<HouseholdPerson[]>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  // Which household the roster on screen belongs to. `loading` is derived from
  // it rather than kept as its own state, so a background poll never flips the
  // board back to a loading state — and so the drift gate is never briefly
  // "one person" for a household that has two.
  const [settledFor, setSettledFor] = useState<string | null>(null);
  const requestGeneration = useRef(0);
  // Stable object identity across polls that return the same roster: a fresh
  // array every 30s would re-run every memo downstream that lists `members`.
  const membersRef = useRef<HouseholdPerson[]>(EMPTY);
  const previousHousehold = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    if (!householdId) return;
    const generation = ++requestGeneration.current;
    try {
      const { data, error: requestError } = await listHouseholdMembers(householdId);
      if (generation !== requestGeneration.current) return;
      if (requestError) {
        setError(requestError);
        // A failed read must not shrink the household. Keeping the last known
        // roster is right here: the one thing worse than a stale roster is a
        // two-person household briefly looking like one person, which would
        // switch the drift panel off mid-review.
        if (settledFor !== householdId) setSettledFor(householdId);
        return;
      }
      const next = (data ?? []).map<HouseholdPerson>((row) => ({
        user_id: row.user_id,
        display_name: row.display_name,
        color: row.color,
        role: row.role,
      }));
      const previous = membersRef.current;
      const unchanged =
        previous.length === next.length &&
        previous.every(
          (row, index) =>
            row.user_id === next[index].user_id &&
            row.display_name === next[index].display_name &&
            row.color === next[index].color &&
            row.role === next[index].role,
        );
      membersRef.current = unchanged ? previous : next;
      setMembers(membersRef.current);
      setError(null);
    } catch {
      if (generation !== requestGeneration.current) return;
      setError("Could not load household members");
    } finally {
      if (generation === requestGeneration.current && settledFor !== householdId) {
        setSettledFor(householdId);
      }
    }
  }, [householdId, settledFor]);

  useEffect(() => {
    // A new household must not inherit the previous one's roster, or a
    // two-person household could briefly show another household's single
    // member and switch the drift gate off. Cleared here rather than during
    // render, which is where ref writes are disallowed.
    if (previousHousehold.current !== householdId) {
      previousHousehold.current = householdId;
      membersRef.current = EMPTY;
      setMembers(EMPTY);
      setSettledFor(null);
    }
    // Loading a separate resource necessarily happens after hydration; the
    // fetch is the point of the effect and every state write inside `refresh`
    // follows an await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [householdId, refresh]);

  useEffect(() => {
    if (!householdId) return;
    const interval = window.setInterval(() => void refresh(), MEMBERS_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [householdId, refresh]);

  return {
    members,
    loading: householdId !== null && settledFor !== householdId,
    hasTwoPeople: members.length >= 2,
    error,
  };
}

/**
 * Merge the roster with names the record already knows.
 *
 * Exported for the review, which needs the same reconciliation without
 * depending on the hook's state.
 *
 * The membership row is authoritative about *who exists*; the item record often
 * has a fresher `noticed_by` spelling, because that is the name a person typed
 * for themselves when they captured something. Neither wins outright: the
 * roster fixes the count, and the record improves the wording.
 *
 * @param {Array<{user_id: string, display_name: string}>} roster from the server
 * @param {Array<{user_id: string, display_name: string}>} derived from items
 */
export function mergeRosterNames(
  roster: Array<HouseholdPerson> | null | undefined,
  derived: Array<{ user_id: string; display_name: string }> | null | undefined,
): Array<HouseholdPerson> {
  if (!Array.isArray(roster) || roster.length === 0) {
    // Degrade to the caller's own list rather than to nothing. The roster is
    // the authority on the COUNT, but a caller that has no roster yet still has
    // a usable list of names.
    return (derived ?? []).map((person) => ({
      user_id: person.user_id,
      display_name: person.display_name,
      color: "",
      role: "member" as const,
    }));
  }
  const byId = new Map();
  for (const person of roster) {
    if (person?.user_id) byId.set(person.user_id, { ...person });
  }
  // Only fill in spellings the roster is missing or that the record has seen
  // more recently; never add people the roster does not contain.
  for (const person of derived ?? []) {
    if (!person?.user_id) continue;
    const existing = byId.get(person.user_id);
    if (existing && !existing.display_name && person.display_name) {
      existing.display_name = person.display_name;
    }
  }
  return [...byId.values()];
}

/** Kept so callers that only need the raw rows can stay on one path. */
export async function fetchHouseholdMembers(householdId: string) {
  return api<HouseholdMember[]>(`/api/households/${householdId}/members`);
}
