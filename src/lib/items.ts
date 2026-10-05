"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convergeItems, isRetryableWriteError } from "./connection.mjs";
import { createDiagnostics } from "./diagnostics.mjs";
import {
  loadPendingWrites,
  pendingWritesKey,
  savePendingWrites,
} from "./pendingWrites.mjs";
import { api, json, type ApiError } from "./api";
import type { Item, Membership } from "./types";

export type ResponsibilityCarryState = {
  id: string;
  label: string;
  carried_by_user_id: string;
  carried_at: string;
};

const POLL_INTERVAL_MS = 20_000;
const diagnostics = createDiagnostics();

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

type PendingWrite = {
  nonce: string;
  text: string;
  createdAt: string;
  noticedBy: string;
  color: string;
};

/**
 * Standing responsibilities somebody has said is on them.
 *
 * Separate from `useHouseholdItems` on purpose: carries are one boolean per
 * responsibility and never change what a row says, so they do not belong in the
 * same state as the items they annotate. Keeping them apart means a failed
 * carry can never blank the board.
 */
export function useResponsibilityCarries(membership: Membership | null) {
  const [carries, setCarries] = useState<ResponsibilityCarryState[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyLabels, setBusyLabels] = useState<Set<string>>(() => new Set());
  const householdId = membership?.household_id ?? null;

  const refresh = useCallback(async () => {
    if (!householdId) {
      setCarries([]);
      return;
    }
    try {
      setCarries(await api<ResponsibilityCarryState[]>(
        `/api/households/${householdId}/responsibilities`,
      ));
    } catch (requestError) {
      const typed = requestError as ApiError;
      diagnostics.record({
        class: "api-query-failure",
        context: "responsibilities:refresh",
        outcome: "error",
        code: typed.code,
      });
      // Left empty rather than cached: a stale carry would tell someone they
      // have a responsibility they have put down.
      setCarries([]);
    }
  }, [householdId]);

  useEffect(() => {
    // Loading a separate resource necessarily happens after hydration; the
    // fetch is the point of the effect and it is guarded by `refresh`, so it
    // cannot cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  /**
   * Say a standing responsibility is on you, or put it down. The endpoint has
   * no notion of a target, so this can only ever be the caller's own
   * declaration — see the carrying rule in AGENTS.md.
   */
  const setCarried = useCallback(
    async (label: string, carrying: boolean) => {
      if (!householdId || busyLabels.has(label)) return;
      setActionError(null);
      setBusyLabels((previous) => new Set(previous).add(label));
      try {
        await api(
          `/api/households/${householdId}/responsibilities/${encodeURIComponent(label)}/carrying`,
          json("PATCH", { carrying }),
        );
        await refresh();
      } catch (requestError) {
        const typed = requestError as ApiError;
        diagnostics.record({
          class: "write-failure",
          context: "responsibilities:carry",
          outcome: "error",
          code: typed.code,
        });
        setActionError(typed.message);
      } finally {
        setBusyLabels((previous) => {
          const next = new Set(previous);
          next.delete(label);
          return next;
        });
      }
    },
    [busyLabels, householdId, refresh],
  );

  return { carries, actionError, busyLabels, refresh, setCarried };
}

export function useHouseholdItems(membership: Membership | null) {
  const [serverItems, setServerItems] = useState<Item[]>([]);
  const [pendingWrites, setPendingWrites] = useState<PendingWrite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [mutatingItemIds, setMutatingItemIds] = useState<Set<string>>(() => new Set());
  const [offline, setOffline] = useState(false);
  const [durabilityLimited, setDurabilityLimited] = useState(false);
  const [confirmedNonces, setConfirmedNonces] = useState<Set<string>>(() => new Set());
  const householdId = membership?.household_id ?? null;
  const storageKey = useMemo(
    () =>
      membership
        ? pendingWritesKey(membership.user_id, membership.household_id)
        : null,
    [membership],
  );
  const pendingRef = useRef<PendingWrite[]>([]);
  const flushingRef = useRef(false);
  const mutatingRef = useRef(new Set<string>());

  const setPending = useCallback(
    (next: PendingWrite[]) => {
      pendingRef.current = next;
      setPendingWrites(next);
      if (storageKey && typeof window !== "undefined") {
        const storage = browserStorage();
        const fullyPersisted = storage
          ? savePendingWrites(storage, storageKey, next)
          : false;
        setDurabilityLimited(next.length > 0 && !fullyPersisted);
      } else if (next.length === 0) {
        setDurabilityLimited(false);
      }
    },
    [storageKey],
  );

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
    if (!householdId || flushingRef.current) return;
    flushingRef.current = true;
    try {
      while (pendingRef.current.length) {
        const entry = pendingRef.current[0]!;
        try {
          await api<Item>(`/api/households/${householdId}/items`, json("POST", {
            text: entry.text,
            clientNonce: entry.nonce,
          }));
          confirmNonce(entry.nonce);
          setPending(
            pendingRef.current.filter((candidate) => candidate.nonce !== entry.nonce),
          );
        } catch (requestError) {
          const typed = requestError as ApiError;
          if (isRetryableWriteError(typed.message, typed.status)) {
            setOffline(true);
            break;
          }

          // A permanently rejected capture must not block later valid captures.
          setPending(
            pendingRef.current.filter((candidate) => candidate.nonce !== entry.nonce),
          );
          setCaptureError(typed.message);
        }
      }

      if (!pendingRef.current.length) await refresh();
    } finally {
      flushingRef.current = false;
    }
  }, [confirmNonce, householdId, refresh, setPending]);

  useEffect(() => {
    if (!storageKey) {
      pendingRef.current = [];
      // Storage recovery necessarily happens after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPendingWrites([]);
      setDurabilityLimited(false);
      return;
    }

    const storage = browserStorage();
    const restored = storage
      ? (loadPendingWrites(storage, storageKey) as PendingWrite[])
      : [];
    pendingRef.current = restored;
    // Storage recovery necessarily happens after hydration.
    setPendingWrites(restored);
    if (restored.length) void flushPendingWrites();
  }, [flushPendingWrites, storageKey]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!householdId) return;

    const sync = () => {
      void refresh();
      if (pendingRef.current.length) void flushPendingWrites();
    };
    const interval = window.setInterval(sync, POLL_INTERVAL_MS);
    const onOnline = () => {
      setOffline(false);
      sync();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [flushPendingWrites, householdId, refresh]);

  const addItem = useCallback(async (text: string) => {
    if (!householdId) return false;
    const trimmed = text.trim();
    if (!trimmed) return false;
    setCaptureError(null);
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
      return true;
    } catch (requestError) {
      const typed = requestError as ApiError;
      diagnostics.record({ class: "write-failure", context: "items:create", outcome: isRetryableWriteError(typed.message, typed.status) ? "queued" : "rejected", code: typed.code });
      if (isRetryableWriteError(typed.message, typed.status)) {
        setOffline(true);
        return true;
      }
      setPending(pendingRef.current.filter((candidate) => candidate.nonce !== nonce));
      setCaptureError(typed.message);
      return false;
    }
  }, [confirmNonce, householdId, membership?.color, membership?.display_name, refresh, setPending]);

  const setResolved = useCallback(async (id: string, resolved: boolean) => {
    if (id.startsWith("pending:") || mutatingRef.current.has(id)) return;

    mutatingRef.current.add(id);
    setActionError(null);
    setMutatingItemIds((previous) => new Set(previous).add(id));
    try {
      const updated = await api<Item>(
        `/api/items/${id}/resolved`,
        json("PATCH", { resolved }),
      );
      setServerItems((previous) =>
        previous.map((item) => (item.id === id ? updated : item)),
      );
    } catch (requestError) {
      const typed = requestError as ApiError;
      diagnostics.record({ class: "write-failure", context: "items:resolve", outcome: "error", code: typed.code });
      setActionError(typed.message);
    } finally {
      mutatingRef.current.delete(id);
      setMutatingItemIds((previous) => {
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
      // Reconcile in the background in case a response was lost after the
      // server committed the change, or another household member changed it.
      void refresh();
    }
  }, [refresh]);

  /**
   * Record, change or clear who actually did the work. Separate from the done
   * mark so the common one-tap path stays one tap, and safe to fail: a lost
   * attribution is recoverable by tapping again, so the error is surfaced but
   * never blocks the board.
   */
  const setResolutionScope = useCallback(
    async (id: string, scope: string | null) => {
      if (id.startsWith("pending:") || mutatingRef.current.has(id)) return;
      mutatingRef.current.add(id);
      setActionError(null);
      setMutatingItemIds((previous) => new Set(previous).add(id));
      try {
        const updated =
          scope === null
            ? await api<Item>(`/api/items/${id}/attribution`, json("DELETE"))
            : await api<Item>(`/api/items/${id}/attribution`, json("PATCH", { scope }));
        setServerItems((previous) =>
          previous.map((item) => (item.id === id ? updated : item)),
        );
      } catch (requestError) {
        const typed = requestError as ApiError;
        diagnostics.record({
          class: "write-failure",
          context: "items:attribute",
          outcome: "error",
          code: typed.code,
        });
        setActionError(typed.message);
      } finally {
        mutatingRef.current.delete(id);
        setMutatingItemIds((previous) => {
          const next = new Set(previous);
          next.delete(id);
          return next;
        });
        void refresh();
      }
    },
    [refresh],
  );

  /**
   * Take an open item on, or put it back down. Only ever the signed-in
   * member's own carry — the endpoint has no notion of a target.
   *
   * Safe to fail the same way attribution is: a lost carry is recoverable by
   * tapping again, so the error is surfaced but never blocks the board.
   */
  const setCarriedBy = useCallback(
    async (id: string, carrying: boolean) => {
      if (id.startsWith("pending:") || mutatingRef.current.has(id)) return;
      mutatingRef.current.add(id);
      setActionError(null);
      setMutatingItemIds((previous) => new Set(previous).add(id));
      try {
        const updated = await api<Item>(
          `/api/items/${id}/carrying`,
          json("PATCH", { carrying }),
        );
        setServerItems((previous) =>
          previous.map((item) => (item.id === id ? updated : item)),
        );
      } catch (requestError) {
        const typed = requestError as ApiError;
        diagnostics.record({
          class: "write-failure",
          context: "items:carry",
          outcome: "error",
          code: typed.code,
        });
        setActionError(typed.message);
      } finally {
        mutatingRef.current.delete(id);
        setMutatingItemIds((previous) => {
          const next = new Set(previous);
          next.delete(id);
          return next;
        });
        void refresh();
      }
    },
    [refresh],
  );

  // Withdraw a capture that was wrong. The row stays on the server — the
  // record of what was noticed is not rewritten — so the client keeps it in the
  // list and lets the derived surfaces filter it out, exactly as it already
  // filters unsynced captures rather than hiding them optimistically away.
  const setRetracted = useCallback(
    async (id: string, retracted: boolean) => {
      if (id.startsWith("pending:") || mutatingRef.current.has(id)) return;
      mutatingRef.current.add(id);
      setActionError(null);
      setMutatingItemIds((previous) => new Set(previous).add(id));
      try {
        const updated = await api<Item>(
          `/api/items/${id}/retracted`,
          json("PATCH", { retracted }),
        );
        setServerItems((previous) =>
          previous.map((item) => (item.id === id ? updated : item)),
        );
      } catch (requestError) {
        const typed = requestError as ApiError;
        diagnostics.record({
          class: "write-failure",
          context: "items:retract",
          outcome: "error",
          code: typed.code,
        });
        setActionError(typed.message);
      } finally {
        mutatingRef.current.delete(id);
        setMutatingItemIds((previous) => {
          const next = new Set(previous);
          next.delete(id);
          return next;
        });
        void refresh();
      }
    },
    [refresh],
  );

  return {
    items,
    loading,
    error,
    captureError,
    actionError,
    mutatingItemIds,
    offline,
    durabilityLimited,
    unsavedCount: pendingWrites.length,
    addItem,
    resolveItem: (id: string) => setResolved(id, true),
    reopenItem: (id: string) => setResolved(id, false),
    setResolutionScope,
    setCarriedBy,
    setRetracted,
  };
}
