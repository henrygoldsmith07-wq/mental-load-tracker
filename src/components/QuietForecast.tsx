"use client";

import { useMemo, useState } from "react";
import {
  forecastUpcomingWork,
  formatForecastWhen,
} from "@/lib/forecast.mjs";
import type { Item } from "@/lib/types";

type ForecastEntry = {
  id: string;
  label: string;
  nextDate: string;
  daysUntil: number;
  typicalDay: string;
  appearances: number;
  weeksSeen: number;
  consistency: number;
  evidence: string;
  examples: string[];
};

function conversationStarter(entry: ForecastEntry): string {
  return `“${entry.label}” often lands around ${entry.typicalDay}. How could we share remembering it before it arrives?`;
}

function CopyStarterButton({ entry }: { entry: ForecastEntry }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(conversationStarter(entry));
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Clipboard access denied — the starter is already on screen in the card.
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="shrink-0 rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:focus-visible:outline-zinc-100"
      data-testid="forecast-copy"
    >
      {copied ? "Copied" : "Copy starter"}
    </button>
  );
}

function ForecastRow({ entry }: { entry: ForecastEntry }) {
  const rhythmLabel =
    entry.weeksSeen >= 4 && entry.consistency >= 0.75
      ? "steady rhythm"
      : "emerging rhythm";

  return (
    <li
      className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50"
      data-testid="forecast-item"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
              {formatForecastWhen(entry.nextDate)}
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {entry.evidence} · often {entry.typicalDay}
            </span>
          </div>
          <p className="mt-2 text-sm font-semibold">{entry.label}</p>
        </div>
        <span className="pill">{rhythmLabel}</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
        <p className="min-w-0 flex-1 text-xs leading-5 text-zinc-500 dark:text-zinc-400">
          “{entry.label}” often lands around {entry.typicalDay}. A heads-up for
          the household, not a new task.
        </p>
        <CopyStarterButton entry={entry} />
      </div>
    </li>
  );
}

export default function QuietForecast({ items }: { items: Item[] }) {
  const entries = useMemo(
    () => forecastUpcomingWork(items) as ForecastEntry[],
    [items],
  );

  if (entries.length === 0) return null;

  return (
    <section
      className="flex w-full flex-col gap-5 rounded-xl border border-blue-200 bg-white p-5 shadow-sm dark:border-blue-950 dark:bg-zinc-950"
      data-testid="quiet-forecast"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 3.75v16.5M3.75 12h16.5M5.8 5.8l12.4 12.4M18.2 5.8 5.8 18.2" />
              <circle cx="12" cy="12" r="3.25" />
            </svg>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-blue-700 dark:text-blue-400">
              Quiet forecast
            </p>
            <h2 className="mt-1 text-lg font-semibold">What may quietly land next</h2>
          </div>
        </div>
        <span className="pill">Next 7 days</span>
      </div>

      <p className="max-w-xl text-sm leading-6 text-zinc-600 dark:text-zinc-400">
        Noticed looks at repeated captures and shows the next likely moment
        before it becomes someone&apos;s private reminder. It only uses the
        household&apos;s own history — no invented deadlines.
      </p>

      <ul className="flex flex-col gap-2">
        {entries.map((entry) => (
          <ForecastRow key={entry.id} entry={entry} />
        ))}
      </ul>

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        Nothing is assigned, added, or sent. The forecast is simply a shared
        chance to get ahead of the remembering.
      </p>
    </section>
  );
}
