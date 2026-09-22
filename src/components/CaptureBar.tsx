"use client";

import { useState } from "react";

type Props = {
  onCapture: (text: string) => Promise<boolean>;
};

export default function CaptureBar({ onCapture }: Props) {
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

  return (
    <div className="flex w-full flex-col gap-1.5">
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
    </div>
  );
}
