"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ApiError } from "./api";
import type { Membership } from "./types";

const MEMBERSHIP_REFRESH_MS = 10_000;

export function useCurrentMembership(
  preferredHouseholdId: string | null = null,
  enabled = true,
) {
  const [membership, setMembership] = useState<Membership | null>(null);
  // Set once a membership request has completed since the account last signed
  // out. `loading` is derived from it (see the return below) rather than kept
  // as its own state, because state written in an effect lags the render that
  // needs it: the moment a session appeared the hook used to report "loaded,
  // nothing found" for exactly one render, and the board read that as "no
  // household" and redirected home — home then redirected back, forever. A
  // trace of two minutes of that loop held 990 round trips between the two
  // pages while every request answered 200.
  const [settled, setSettled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const requestGeneration = useRef(0);
  // Keep the membership object identity stable across polls that return the
  // same row. A fresh object per poll re-runs every page effect that lists
  // `membership` in its dependencies, which is what made the board and home
  // routes refetch each other's payloads in a loop.
  const membershipRef = useRef<Membership | null>(null);

  const refresh = useCallback(async () => {
    const generation = ++requestGeneration.current;
    const query = preferredHouseholdId
      ? `?householdId=${encodeURIComponent(preferredHouseholdId)}`
      : "";
    try {
      const rows = await api<Membership[]>(`/api/memberships${query}`);
      if (generation !== requestGeneration.current) return;
      const next = rows[0] ?? null;
      const previous = membershipRef.current;
      const unchanged =
        previous === next ||
        (previous !== null &&
          next !== null &&
          previous.household_id === next.household_id &&
          previous.user_id === next.user_id &&
          previous.role === next.role &&
          previous.display_name === next.display_name &&
          previous.updated_at === next.updated_at);
      membershipRef.current = unchanged ? previous : next;
      setMembership(membershipRef.current);
      setError(null);
      setErrorStatus(null);
    } catch (requestError) {
      if (generation !== requestGeneration.current) return;
      const typed = requestError as ApiError;
      // A transient polling failure must not erase a membership that was
      // already verified. Only explicit auth/access responses invalidate it.
      if (typed.status === 401 || typed.status === 403 || typed.status === 404) {
        membershipRef.current = null;
        setMembership(null);
      }
      setError(typed.message || "Could not load membership");
      setErrorStatus(typed.status ?? null);
    } finally {
      if (generation === requestGeneration.current) {
        setSettled(true);
      }
    }
  }, [preferredHouseholdId]);

  useEffect(() => {
    if (!enabled) {
      requestGeneration.current += 1;
      // A signed-out screen must not retain another account's household.
      membershipRef.current = null;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMembership(null);
      setError(null);
      setErrorStatus(null);
      setSettled(false);
      return;
    }
    // Background polls never flip `loading` back on, so a refresh cannot
    // blank a board the household is already looking at.
    void refresh();
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const interval = window.setInterval(() => void refresh(), MEMBERSHIP_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, refresh]);

  return {
    membership,
    loading: enabled && !settled,
    error,
    errorStatus,
    refresh,
  };
}
