"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  convergeItems,
  isRetryableWriteError,
  itemsFingerprint,
  nextBackoffMs,
  nextPollPlan,
  pruneConfirmedNonces,
  RESPONSIVE_POLL_MS,
} from "./connection.mjs";
import { createDiagnostics } from "./diagnostics.mjs";
import {
  loadPendingWrites,
  MAX_PENDING_WRITES,
  pendingWritesKey,
  savePendingWrites,
} from "./pendingWrites.mjs";
import { api, apiConditional, json, type ApiError } from "./api";
import type { Item, Membership } from "./types";

export type ResponsibilityCarryState = {
  id: string;
  label: string;
  carried_by_user_id: string;
  carried_at: string;
};

/**
 * Ceiling for the failure backoff. Deliberately modest: this is a household's
 * own board, not a public API, so the worst case we want is "the copy is a
 * couple of minutes stale while the server recovers", not "stop trying". The
 * `online`/`visibilitychange` handlers below cut straight back to the normal
 * cadence the moment the connection is back, so a long backoff never outlives
 * the outage it is responding to.
 */
const MAX_BACKOFF_MS = 120_000;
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
    async (label: string, carrying: boolean): Promise<boolean> => {
      if (!householdId || busyLabels.has(label)) return false;
      setActionError(null);
      setBusyLabels((previous) => new Set(previous).add(label));
      try {
        await api(
          `/api/households/${householdId}/responsibilities/${encodeURIComponent(label)}/carrying`,
          json("PATCH", { carrying }),
        );
        await refresh();
        return true;
      } catch (requestError) {
        const typed = requestError as ApiError;
        diagnostics.record({
          class: "write-failure",
          context: "responsibilities:carry",
          outcome: "error",
          code: typed.code,
        });
        setActionError(typed.message);
        return false;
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
  /**
   * Text of a queued capture the server rejected permanently. The direct
   * failure path shows its text in CaptureBar, but a queued write is flushed
   * from here with no component to hold it — without this, the banner claims
   * the text is shown while the capture has been dropped entirely.
   */
  const [rejectedText, setRejectedText] = useState<string | null>(null);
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
  /**
   * The fingerprint of the last list the server sent, and whether the refresh
   * that produced it found anything different.
   */
  const fingerprintRef = useRef<string>("");
  /**
   * The validator the last answer carried, sent back on the next poll so the
   * server can answer "not modified" instead of sending the board again.
   */
  const etagRef = useRef<string | null>(null);

  /**
   * `pruneConfirmed` is false on the success path of a write: the nonce must
   * survive until the follow-up refresh has put the server's copy on screen.
   * Pruning it in the same batch that empties the queue makes the optimistic
   * row vanish before the authoritative row arrives — the capture blinks out
   * on exactly the slow connections the queue exists for.
   */
  const updatePending = useCallback(
    (next: PendingWrite[], pruneConfirmed = true) => {
      // The durable queue is capped at the newest 100. Cap the in-memory copy
      // too, or a long offline session shows unsaved rows that vanish on
      // reload because localStorage never held them.
      const bounded = next.length > MAX_PENDING_WRITES ? next.slice(-MAX_PENDING_WRITES) : next;
      pendingRef.current = bounded;
      setPendingWrites(bounded);
      if (pruneConfirmed) {
        setConfirmedNonces((previous) => {
          if (previous.size === 0) return previous;
          const pruned = pruneConfirmedNonces(previous, bounded);
          return pruned.size === previous.size ? previous : pruned;
        });
      }
      if (storageKey && typeof window !== "undefined") {
        const storage = browserStorage();
        const fullyPersisted = storage
          ? savePendingWrites(storage, storageKey, bounded)
          : false;
        setDurabilityLimited(bounded.length > 0 && !fullyPersisted);
      } else if (bounded.length === 0) {
        setDurabilityLimited(false);
      }
    },
    [storageKey],
  );

  const setPending = useCallback(
    (next: PendingWrite[]) => updatePending(next, true),
    [updatePending],
  );

  const confirmNonce = useCallback((nonce: string) => {
    setConfirmedNonces((previous) => new Set(previous).add(nonce));
  }, []);


  const items = useMemo(
    () => convergeItems(serverItems, pendingWrites, confirmedNonces),
    [serverItems, pendingWrites, confirmedNonces],
  );

  /**
   * Reload the board. Returns whether the load succeeded so the poll loop can
   * back off on a down or offline server instead of retrying on a fixed timer
   * (see the polling effect below).
   *
   * The request asks whether anything has changed, using the validator the
   * last answer carried. An unchanged board is answered with an empty
   * response, so an idle board costs a few dozen bytes a poll instead of a
   * copy of everything the household has noticed — and, just as importantly,
   * the board is not re-rendered three times a minute to be told nothing
   * happened.
   */
  const refresh = useCallback(async () => {
    if (!householdId) {
      setServerItems([]);
      setLoading(false);
      return true;
    }
    try {
      const result = await apiConditional<Item[]>(
        `/api/households/${householdId}/items` +
          (etagRef.current ? `?ifChangedSince=${encodeURIComponent(etagRef.current)}` : ""),
      );
      if (result.notModified) {
        // Nothing changed, so there is nothing to draw. Saying so is not the
        // same as doing nothing: the board is still up to date.
        setError(null);
        setOffline(false);
        return true;
      }
      const next = result.data ?? [];
      if (result.etag) etagRef.current = result.etag;
      const fingerprint = itemsFingerprint(next);
      const unchanged = fingerprint === fingerprintRef.current;
      fingerprintRef.current = fingerprint;
      // A board that has not changed must not be re-rendered. Setting the
      // state to a new array of the same rows would redraw everything three
      // times a minute for no reason at all.
      if (!unchanged) setServerItems(next);
      // Now the authoritative rows are on screen; confirmed nonces whose
      // optimistic rows are gone can be dropped without a visible flicker.
      setConfirmedNonces((previous) => {
        if (previous.size === 0) return previous;
        const pruned = pruneConfirmedNonces(previous, pendingRef.current);
        return pruned.size === previous.size ? previous : pruned;
      });
      setError(null);
      setOffline(false);
      return true;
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
      return false;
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
          const created = await api<Item>(`/api/households/${householdId}/items`, json("POST", {
            text: entry.text,
            clientNonce: entry.nonce,
          }));
          // Put the confirmed row on screen BEFORE the nonce hides the
          // optimistic one, so the capture never blinks out between the POST
          // and the follow-up GET.
          setServerItems((previous) => [created, ...previous.filter((row) => row.id !== created.id)]);
          confirmNonce(entry.nonce);
          updatePending(
            pendingRef.current.filter((candidate) => candidate.nonce !== entry.nonce),
            false,
          );
        } catch (requestError) {
          const typed = requestError as ApiError;
          if (isRetryableWriteError(typed.message, typed.status)) {
            setOffline(true);
            break;
          }

          // A permanently rejected capture must not block later valid captures,
          // but its words are still the user's — surface them instead of
          // silently dropping them while a banner promises they are shown.
          setPending(
            pendingRef.current.filter((candidate) => candidate.nonce !== entry.nonce),
          );
          setRejectedText(entry.text);
          setCaptureError(typed.message);
        }
      }

      if (!pendingRef.current.length) await refresh();
    } finally {
      flushingRef.current = false;
    }
  }, [confirmNonce, householdId, refresh, setPending, updatePending]);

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

    let timer = 0;
    let attempt = 0;
    let stopped = false;

    // Self-scheduling rather than setInterval on purpose: a fixed interval
    // cannot back off. When the server is down or the device is offline, a
    // 20s interval retries forever and hammers an endpoint that is already
    // struggling; a self-scheduled timeout can widen the gap after each
    // failure (full-jitter backoff) and collapse straight back to the normal
    // cadence the moment a poll succeeds.
    const schedule = (delay: number) => {
      if (stopped) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(tick, delay);
    };

    const tick = async () => {
      if (stopped) return;
      // Nobody is reading a backgrounded tab. Polling it drains a phone's
      // battery and mobile data for a copy of the board that goes unseen — and
      // this app lives on phones. The visibilitychange handler below refreshes
      // the instant the tab is looked at again, so nothing is missed. The
      // timer is not merely skipped here but stopped: a backgrounded tab that
      // woke every 20 seconds to check whether it was still backgrounded spent
      // the battery without saving a single byte of data.
      if (document.visibilityState === "hidden") return;
      const ok = await refresh();
      if (pendingRef.current.length) void flushPendingWrites();
      attempt = ok ? 0 : attempt + 1;

      if (!ok) {
        // Full-jitter backoff widens the gap after each failure, but its lower
        // bound is zero — a locally-refused connection rejects in under a
        // millisecond, so a bare nextBackoffMs(1, …) can fire an immediate
        // re-poll. Floor the failure delay at the responsive interval so a
        // failed poll is never faster than a normal one, and cap it so the gap
        // stops growing.
        schedule(
          Math.min(
            MAX_BACKOFF_MS,
            RESPONSIVE_POLL_MS + nextBackoffMs(attempt, RESPONSIVE_POLL_MS, MAX_BACKOFF_MS - RESPONSIVE_POLL_MS),
          ),
        );
        return;
      }

      const plan = nextPollPlan({
        ok,
        failureDelayMs: Math.min(
          MAX_BACKOFF_MS,
          RESPONSIVE_POLL_MS + nextBackoffMs(attempt, RESPONSIVE_POLL_MS, MAX_BACKOFF_MS - RESPONSIVE_POLL_MS),
        ),
      });
      schedule(plan.delayMs);
    };

    // A deliberate reason to look now (back online, tab shown): pull at once
    // and restart the cadence from a clean slate.
    const sync = () => {
      attempt = 0;
      void tick();
    };
    const onOnline = () => {
      setOffline(false);
      sync();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };

    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    schedule(RESPONSIVE_POLL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [flushPendingWrites, householdId, refresh]);

  const addItem = useCallback(async (text: string) => {
    if (!householdId) return false;
    const trimmed = text.trim();
    if (!trimmed) return false;
    setCaptureError(null);
    setRejectedText(null);
    const nonce = crypto.randomUUID();
    const entry: PendingWrite = {
      nonce,
      text: trimmed,
      createdAt: new Date().toISOString(),
      noticedBy: membership?.display_name ?? "You",
      color: membership?.color ?? "#6366f1",
    };
    setPending([...pendingRef.current, entry]);
    if (flushingRef.current) {
      // The serialized flush loop drains the queue and will POST this entry
      // when it reaches it. Posting here as well sends the same nonce twice;
      // the server's unique index turns the second into a 500 and a spurious
      // "offline" flash on a healthy connection.
      return true;
    }
    try {
      const created = await api<Item>(`/api/households/${householdId}/items`, json("POST", { text: trimmed, clientNonce: nonce }));
      // The POST already returned the authoritative row. Show it before the
      // confirmed nonce hides the optimistic one; otherwise the row vanishes
      // until the next GET, which on a slow link is a visible blink.
      setServerItems((previous) => [created, ...previous.filter((row) => row.id !== created.id)]);
      confirmNonce(nonce);
      updatePending(pendingRef.current.filter((candidate) => candidate.nonce !== nonce), false);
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
  }, [confirmNonce, householdId, membership?.color, membership?.display_name, refresh, setPending, updatePending]);

  const setResolved = useCallback(async (id: string, resolved: boolean) => {
    if (id.startsWith("pending:") || mutatingRef.current.has(id)) return false;

    mutatingRef.current.add(id);
    setActionError(null);
    setMutatingItemIds((previous) => new Set(previous).add(id));
    let saved = false;
    try {
      const updated = await api<Item>(
        `/api/items/${id}/resolved`,
        json("PATCH", { resolved }),
      );
      setServerItems((previous) =>
        previous.map((item) => (item.id === id ? updated : item)),
      );
      saved = true;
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
    // Whether it actually took, so the board can announce the answer rather
    // than the intention.
    return saved;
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
    async (id: string, carrying: boolean): Promise<boolean> => {
      if (id.startsWith("pending:") || mutatingRef.current.has(id)) return false;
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
        return true;
      } catch (requestError) {
        const typed = requestError as ApiError;
        diagnostics.record({
          class: "write-failure",
          context: "items:carry",
          outcome: "error",
          code: typed.code,
        });
        setActionError(typed.message);
        return false;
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
    rejectedText,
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
