"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import type { Membership } from "./types";

const MEMBERSHIP_REFRESH_MS = 10_000;

export function useCurrentMembership(preferredHouseholdId: string | null = null) {
  const [membership, setMembership] = useState<Membership | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const query = preferredHouseholdId ? `?householdId=${encodeURIComponent(preferredHouseholdId)}` : "";
    try {
      const rows = await api<Membership[]>(`/api/memberships${query}`);
      setMembership(rows[0] ?? null);
      setError(null);
    } catch (requestError) {
      setMembership(null);
      setError(requestError instanceof Error ? requestError.message : "Could not load membership");
    } finally {
      setLoading(false);
    }
  }, [preferredHouseholdId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const interval = window.setInterval(() => void refresh(), MEMBERSHIP_REFRESH_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  return { membership, loading, error, refresh };
}
