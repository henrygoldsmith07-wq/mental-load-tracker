"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { inferCategory } from "@/lib/categories.mjs";

type Props = {
  onCapture: (text: string) => Promise<void>;
};

export default function CaptureBar({ onCapture }: Props) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const category = useMemo(() => inferCategory(text), [text]);

  // "/" jumps straight to capture from anywhere on the board — the fastest
  // path from noticing to recording. Ignored while already typing.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (event.key === "/" && !typing) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setText("");
    await onCapture(trimmed);
    setSubmitting(false);
  }

  return (
    <div className="flex w-full flex-col gap-1.5">
      <form onSubmit={handleSubmit} className="flex w-full gap-2">
      <input
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What did you just notice needs doing?"
        aria-label="What did you notice needs doing?"
        className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700 dark:bg-zinc-950"
        maxLength={280}
      />
      <button
        type="submit"
        disabled={!text.trim() || submitting}
        className="min-h-11 rounded-md bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
      >
        Log it
      </button>
      </form>
      {category && (
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Filed under <span className="font-medium">{category.label}</span>{" "}
          automatically — nothing to pick.
        </p>
      )}
    </div>
  );
}
