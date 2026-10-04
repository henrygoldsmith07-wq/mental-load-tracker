"use client";

import { useState } from "react";

type Props = {
  onCapture: (text: string) => Promise<boolean>;
  /**
   * Responsibilities the household has captured before and that are plausibly
   * due again, from the shared rhythm engine. Each is one tap instead of
   * retyping a string the app already holds.
   */
  suggestions?: { id: string; label: string }[];
};

export default function CaptureBar({ onCapture, suggestions = [] }: Props) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || submitting) return;

    setSubmitting(true);
    setText("");
    try {
      const accepted = await onCapture(trimmed);
      if (!accepted) {
        // Do not overwrite anything the user started typing while the request
        // was in flight. Restore only when the box is still empty.
        setText((current) => current || trimmed);
      }
    } catch {
      setText((current) => current || trimmed);
    } finally {
      setSubmitting(false);
    }
  }

  /** One tap re-captures a known responsibility, using the household's own wording. */
  async function handleSuggestion(label: string) {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCapture(label);
    } catch {
      // The capture box's own error handling covers the typed path; a chip is
      // fire-and-forget, so a failure here simply does not re-capture.
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <form onSubmit={handleSubmit} className="flex w-full gap-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Add what you noticed this week"
          aria-label="Add what you noticed this week"
          className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700 dark:bg-zinc-950"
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
              className="min-h-9 rounded-full border border-zinc-200 px-2.5 py-1 text-xs text-zinc-600 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:focus-visible:outline-zinc-100"
            >
              {suggestion.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
