"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convergeItems, isRetryableWriteError } from "./connection.mjs";
import { createDiagnostics } from "./diagnostics.mjs";
import { api, json, type ApiError } from "./api";
import type { Item, Membership } from "./types";

const POLL_INTERVAL_MS = 20_000;
const diagnostics = createDiagnostics();

type PendingWrite = {
  nonce: string;
  text: string;
  createdAt: string;
  noticedBy: string;
  color: string;
};

export function useHouseholdItems(membership: Membership | null) {
  const [serverItems, setServerItems] = useState<Item[]>([]);
  const [pendingWrites, setPendingWrites] = useState<PendingWrite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [confirmedNonces, setConfirmedNonces] = useState<Set<string>>(() => new Set());
  const householdId = membership?.household_id ?? null;
  const pendingRef = useRef<PendingWrite[]>([]);

  const setPending = useCallback((next: PendingWrite[]) => {
    pendingRef.current = next;
    setPendingWrites(next);
  }, []);

  const confirmNonce = useCallback((nonce: string) => {
    setConfirmedNonces((previous) => new Set(previous).add(nonce));
  }, []);

  const items = useMemo(
    () => convergeItems(serverItems, pendingWrites, confirmedNonces),
    [serverItems, pendingWrites, confirmedNonces],
  );

  const refresh = useCallback(async () => {
    if (!householdId) {
      setServerItems([]);
      setLoading(false);
      return;
    }
    try {
      setServerItems(await api<Item[]>(`/api/households/${householdId}/items`));
      setError(null);
      setOffline(false);
    } catch (requestError) {
      const typed = requestError as ApiError;
      diagnostics.record({ class: "api-query-failure", context: "items:refresh", outcome: "error", code: typed.code });
      if (typed.status === 401 || typed.status === 403 || typed.status === 404) {
        diagnostics.record({ class: "access-denied", context: "items:refresh", outcome: "denied" });
        setServerItems([]);
      } else {
        setOffline(true);
      }
      setError(typed.message);
    } finally {
      setLoading(false);
    }
  }, [householdId]);

  const flushPendingWrites = useCallback(async () => {
    if (!householdId) return;
    let remaining = pendingRef.current;
    while (remaining.length) {
      const entry = remaining[0]!;
      try {
        await api<Item>(`/api/households/${householdId}/items`, json("POST", {
          text: entry.text,
          clientNonce: entry.nonce,
        }));
        confirmNonce(entry.nonce);
        remaining = remaining.slice(1);
        setPending(remaining);
      } catch (requestError) {
        const typed = requestError as ApiError;
        if (isRetryableWriteError(typed.message)) {
          setOffline(true);
          break;
        }
        remaining = remaining.slice(1);
        setPending(remaining);
        setError(typed.message);
        break;
      }
    }
    if (!pendingRef.current.length) await refresh();
  }, [confirmNonce, householdId, refresh, setPending]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!householdId) return;
    const interval = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    const onOnline = () => {
      setOffline(false);
      void refresh();
      void flushPendingWrites();
    };
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [flushPendingWrites, householdId, refresh]);

  const addItem = useCallback(async (text: string) => {
    if (!householdId) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    const nonce = crypto.randomUUID();
    const entry: PendingWrite = {
      nonce,
      text: trimmed,
      createdAt: new Date().toISOString(),
      noticedBy: membership?.display_name ?? "You",
      color: membership?.color ?? "#6366f1",
    };
    setPending([...pendingRef.current, entry]);
    try {
      await api<Item>(`/api/households/${householdId}/items`, json("POST", { text: trimmed, clientNonce: nonce }));
      confirmNonce(nonce);
      setPending(pendingRef.current.filter((candidate) => candidate.nonce !== nonce));
      await refresh();
    } catch (requestError) {
      const typed = requestError as ApiError;
      diagnostics.record({ class: "write-failure", context: "items:create", outcome: isRetryableWriteError(typed.message) ? "queued" : "rejected", code: typed.code });
      if (isRetryableWriteError(typed.message)) {
        setOffline(true);
        return;
      }
      setPending(pendingRef.current.filter((candidate) => candidate.nonce !== nonce));
      setError(typed.message);
    }
  }, [confirmNonce, householdId, membership?.color, membership?.display_name, refresh, setPending]);

  const setResolved = useCallback(async (id: string, resolved: boolean) => {
    if (id.startsWith("pending:")) return;
    try {
      await api<Item>(`/api/items/${id}/resolved`, json("PATCH", { resolved }));
      setError(null);
    } catch (requestError) {
      const typed = requestError as ApiError;
      diagnostics.record({ class: "write-failure", context: "items:resolve", outcome: "error", code: typed.code });
      setError(typed.message);
    }
    await refresh();
  }, [refresh]);

  return {
    items, loading, error, offline, unsavedCount: pendingWrites.length, addItem,
    resolveItem: (id: string) => setResolved(id, true),
    reopenItem: (id: string) => setResolved(id, false),
  };
}
