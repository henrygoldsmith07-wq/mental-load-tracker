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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const requestGeneration = useRef(0);

  const refresh = useCallback(async () => {
    const generation = ++requestGeneration.current;
    if (!enabled) {
      setLoading(false);
      return;
    }
    const query = preferredHouseholdId ? `?householdId=${encodeURIComponent(preferredHouseholdId)}` : "";
    try {
      const rows = await api<Membership[]>(`/api/memberships${query}`);
      if (generation !== requestGeneration.current) return;
      setMembership(rows[0] ?? null);
      setError(null);
      setErrorStatus(null);
    } catch (requestError) {
      if (generation !== requestGeneration.current) return;
      const typed = requestError as ApiError;
      // A transient polling failure must not erase a membership that was
      // already verified. Only explicit auth/access responses invalidate it.
      if (typed.status === 401 || typed.status === 403 || typed.status === 404) {
        setMembership(null);
      }
      setError(typed.message || "Could not load membership");
      setErrorStatus(typed.status ?? null);
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false);
      }
    }
  }, [enabled, preferredHouseholdId]);

  useEffect(() => {
    if (!enabled) {
      requestGeneration.current += 1;
      // A signed-out screen must not retain another account's household.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMembership(null);
      setError(null);
      setLoading(false);
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    void refresh();
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const interval = window.setInterval(() => void refresh(), MEMBERSHIP_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, refresh]);

  return { membership, loading, error, errorStatus, refresh };
}
