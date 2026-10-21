"use client";

import { useState } from "react";
import { splitCapturedEntries } from "@/lib/memory";

type Props = {
  onCapture: (text: string) => Promise<boolean>;
  /**
   * Called once with everything that was captured, after the captures have
   * been accepted. The board announces it: a screen-reader user pressing
   * "Log it" needs to hear the answer, not only watch the box empty and a
   * row appear.
   */
  onCaptured?: (entries: string[]) => void;
  /**
   * Responsibilities the household has captured before and that are plausibly
   * due again, from the shared rhythm engine. Each is one tap instead of
   * retyping a string the app already holds.
   */
  suggestions?: { id: string; label: string }[];
  /**
   * The capture box itself.
   *
   * The weekly review stands down on a clear board, and its way back in is
   * this box, so something else on the screen has to be able to put the caret
   * in it. React passes `ref` as an ordinary prop, so the box can be handed
   * out without a wrapper component around it.
   */
  ref?: React.Ref<HTMLTextAreaElement>;
};

export default function CaptureBar({
  onCapture,
  onCaptured,
  suggestions = [],
  ref,
}: Props) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Text that failed to save, kept where it actually is rather than merged
  // back into the box. Merging silently discarded it whenever the user had
  // typed something while the request was in flight — while the banner still
  // told them "its text is back in the box so you can edit it". An honest
  // product does not claim to have kept something it threw away.
  const [rejected, setRejected] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || submitting) return;

    // Several things listed at once become several captures. Uses the same
    // splitter as the recall ritual, so one string is never read two ways.
    const entries = splitCapturedEntries(trimmed);
    if (entries.length === 0) return;

    setSubmitting(true);
    setText("");
    setRejected(null);
    let accepted = true;
    const saved: string[] = [];
    for (const entry of entries) {
      // Sequential on purpose: a list of captures should reach the board in
      // the order it was written.
      const ok = await onCapture(entry);
      if (ok) saved.push(entry);
      else accepted = false;
    }
    if (!accepted) setRejected(trimmed);
    else onCaptured?.(saved);
    setSubmitting(false);
  }

  /** One tap re-captures a known responsibility, using the household's own wording. */
  async function handleSuggestion(label: string) {
    if (submitting) return;
    setSubmitting(true);
    try {
      if (await onCapture(label)) onCaptured?.([label]);
    } catch {
      // The capture box's own error handling covers the typed path; a chip is
      // fire-and-forget, so a failure here simply does not re-capture.
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-2">
      {rejected && (
        <p className="text-xs text-amber-800 dark:text-amber-300">
          This didn&apos;t save: {rejected}
        </p>
      )}
      <form onSubmit={handleSubmit} className="flex w-full items-end gap-2">
        {/* A textarea, not an input: an `<input>` cannot contain a newline, so
            a pasted list could never actually be typed or pasted as one — the
            list handling below was unreachable through the UI. Two rows tall so
            the single-capture case, which is the overwhelmingly common one,
            still looks like a one-line box. */}
        <textarea
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter submits, as it did with the single-line field. Shift+Enter
            // inserts a newline, which is how several things are listed.
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          // The accessible name is kept stable across the placeholder change: tests and
          // assistive technology both locate this control by it.
          placeholder="Add what you noticed this week — one per line"
          aria-label="Add what you noticed this week"
          rows={2}
          className="min-w-0 flex-1 resize-y rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700 dark:bg-zinc-950"
          maxLength={280}
        />
        <button
          type="submit"
          disabled={!text.trim() || submitting}
          aria-busy={submitting}
          className="min-h-11 rounded-md bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
        >
          {submitting ? "Saving…" : "Log it"}
        </button>
      </form>

      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="recapture-suggestions">
          <span className="text-xs text-zinc-400 dark:text-zinc-500">
            Seen before:
          </span>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion.id}
              type="button"
              disabled={submitting}
              onClick={() => handleSuggestion(suggestion.label)}
              className="min-h-11 rounded-full border border-zinc-200 px-2.5 py-1 text-xs text-zinc-600 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:focus-visible:outline-zinc-100"
            >
              {suggestion.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
