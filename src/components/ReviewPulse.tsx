"use client";

import { useEffect, useMemo, useState } from "react";
import {
  PULSE_SCALE,
  formatPulseHistory,
  needsPulse,
  recordReviewOpened,
  savePulseAnswers,
  summarizePulse,
} from "@/lib/reviewPulse.mjs";

type PulseRecords = {
  week: string;
  openedAt?: string;
  clarity?: number;
  followThrough?: number;
}[];

function readStored(): PulseRecords {
  try {
    return JSON.parse(window.localStorage.getItem("noticed.review-pulse.v1") ?? "[]");
  } catch {
    return [];
  }
}

const QUESTIONS = [
  { key: "clarity" as const, text: "I have a clear picture of what my partner is carrying." },
  { key: "followThrough" as const, text: "Things we noticed actually got done." },
];

export default function ReviewPulse() {
  const [ready, setReady] = useState(false);
  const [records, setRecords] = useState<PulseRecords>([]);
  const [dismissed, setDismissed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      recordReviewOpened(window.localStorage);
    } catch {
      // Storage unavailable — the pulse simply never appears.
    }
    // Browser-only storage read; must happen after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRecords(readStored());
    setReady(true);
  }, []);

  const ask = useMemo(
    () => ready && !dismissed && needsPulse(records),
    [ready, dismissed, records],
  );
  const summary = useMemo(() => summarizePulse(records), [records]);

  function answer(key: "clarity" | "followThrough", value: number) {
    const current = readStored();
    const next = savePulseAnswers(window.localStorage, {
      clarity: key === "clarity" ? value : current.at(-1)?.clarity ?? 0,
      followThrough: key === "followThrough" ? value : current.at(-1)?.followThrough ?? 0,
    });
    setRecords(next as PulseRecords);
  }

  async function copyHistory() {
    try {
      await navigator.clipboard.writeText(formatPulseHistory(records));
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Clipboard unavailable; the data stays on-device either way.
    }
  }

  if (!ready) return null;

  if (ask) {
    return (
      <div className="flex flex-col gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-900">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            Optional check-in
          </h3>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="text-xs text-zinc-500 underline hover:text-zinc-700 dark:hover:text-zinc-300"
          >
            Skip
          </button>
        </div>
        {QUESTIONS.map((question) => (
          <fieldset key={question.key} className="flex flex-col gap-1.5">
            <legend className="text-sm">{question.text}</legend>
            <div className="flex flex-wrap gap-1.5">
              {PULSE_SCALE.map((label, value) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => answer(question.key, value)}
                  aria-label={`${question.text} — ${label}`}
                  className="min-h-9 rounded-md border border-zinc-200 px-3 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:focus-visible:outline-zinc-100"
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Stays on this device. No accounts, no analytics.
        </p>
      </div>
    );
  }

  if (summary && summary.weeksAnswered > 0) {
    return (
      <div className="flex items-center justify-between gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-900">
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          {summary.weeksAnswered}{" "}
          {summary.weeksAnswered === 1 ? "week" : "weeks"} of check-ins on this
          device.
        </p>
        <button
          type="button"
          onClick={copyHistory}
          className="shrink-0 rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          {copied ? "Copied" : "Copy history"}
        </button>
      </div>
    );
  }

  return null;
}
