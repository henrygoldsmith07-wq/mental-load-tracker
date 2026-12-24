"use client";

/**
 * The one thing that gates the whole product, said once, where it matters.
 *
 * Almost everything Noticed is for requires two people: the drift observation,
 * the redistribution prompt, the noticing-balance comparison. A household of
 * one gets a board that records what they noticed — useful, but a fraction of
 * the product — and, critically, no signal anywhere that the reason it feels
 * thin is that nobody else is in it yet.
 *
 * The invite control existed, but it lived inside the bottom disclosure, below
 * the review, labelled "Household and settings". So the single highest-value
 * action a new household can take was four panels down the page, behind a
 * toggle, with no indication it was missing.
 *
 * This says it plainly, above the board, and stops saying it the moment a
 * second person arrives — because nagging a household that has already done
 * the thing is worse than never mentioning it.
 *
 * It never names the partner as a task, never counts anything, and never
 * claims the household is imbalanced. It states a fact about the membership
 * and offers one action.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useClock } from "@/lib/ClockProvider";
import { createHouseholdInvitation } from "@/lib/household";
import {
  dismissNudge,
  isNudgeDismissed,
  nudgeDismissalStorageKey,
  readNudgeDismissal,
} from "@/lib/nudge.mjs";

type Props = {
  householdId: string;
  /** False once a second person has joined; the panel then says nothing. */
  waiting: boolean;
};

export default function WaitingForPartner({ householdId, waiting }: Props) {
  const now = useClock();
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const loadingRef = useRef(false);

  /**
   * Whether this person has already said "not now".
   *
   * It used to be a `useState` and nothing else, so the promise lasted exactly
   * as long as the page: the panel was back on the next reload, which is the
   * same as never having offered the choice at all. Now it is remembered, per
   * household, and read before the panel is first drawn — so a household that
   * has said no does not watch the panel appear and disappear.
   *
   * This is a client-only read. The panel is only ever rendered once the
   * roster has loaded, which happens in the browser, so there is nothing to
   * disagree with on the server.
   */
  const storageKey = useMemo(() => nudgeDismissalStorageKey(householdId), [householdId]);
  const [dismissed, setDismissed] = useState(() => {
    if (typeof window === "undefined") return false;
    return isNudgeDismissed(readNudgeDismissal(window.localStorage, storageKey), now);
  });

  function handleDismiss() {
    setDismissed(true);
    try {
      dismissNudge(window.localStorage, storageKey, now);
    } catch {
      // The panel is gone for now either way; if the browser will not keep the
      // record, it comes back on the next visit and the invitation is still in
      // "Household and settings".
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A household that has grown to two people stops being told it is waiting:
  // the render below returns null, which is the whole mechanism. No effect
  // needed — and an effect here would be a cascading render for no gain.

  async function create() {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);
    const result = await createHouseholdInvitation(householdId);
    loadingRef.current = false;
    if (!mounted.current) return;
    setLoading(false);
    if (result.error || !result.data) {
      setError(result.error ?? "Could not create an invitation link.");
      return;
    }
    // Bearer token in the fragment so it is not sent in request logs or
    // Referer headers — the same rule the settings panel follows.
    setUrl(`${window.location.origin}/#invite=${encodeURIComponent(result.data.token)}`);
    setOpen(true);
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => {
        if (mounted.current) setCopied(false);
      }, 2000);
    } catch {
      setError("Could not copy the link. Select it and copy it manually.");
    }
  }

  if (!waiting || dismissed) return null;

  return (
    <section
      aria-labelledby="waiting-for-partner"
      data-testid="waiting-for-partner"
      className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <h2 id="waiting-for-partner" className="text-sm font-semibold">
        Noticed works with two people
      </h2>
      <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
        You can use this board on your own, and it will keep what you notice.
        What it cannot do alone is show you the part that lives in someone
        else&apos;s head — who keeps bringing a thing up, and whether anyone has
        ever said it is theirs.
      </p>

      {!open ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={create}
            disabled={loading}
            aria-busy={loading}
            data-testid="waiting-invite"
            className="min-h-11 rounded-md bg-zinc-900 px-3 py-2 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
          >
            {loading ? "Creating…" : "Invite your partner"}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            data-testid="waiting-dismiss"
            className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium text-zinc-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:focus-visible:outline-zinc-100"
          >
            Not now
          </button>
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          <label htmlFor="waiting-invite-link" className="text-sm font-medium">
            Send your partner this link
          </label>
          <div className="flex gap-2">
            <input
              id="waiting-invite-link"
              value={url ?? ""}
              readOnly
              data-testid="waiting-invite-link"
              className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-xs dark:border-zinc-700"
            />
            <button
              type="button"
              onClick={copy}
              className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            One link, one person, this household. It expires after 7 days and
            stops working once it is used. You can make another any time from
            Household and settings.
          </p>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="min-h-11 self-start text-sm font-medium text-zinc-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:text-zinc-300 dark:focus-visible:outline-zinc-100"
          >
            Close
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
