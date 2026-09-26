"use client";

import { useMemo, useState } from "react";
import type { Item } from "@/lib/types";
import { buildMonthlyReview, findUpcoming } from "@/lib/patterns.mjs";

const MAX_THEME_BARS = 6;
const MAX_RECURRING_SHOWN = 4;

type ThemePerson = {
  key?: string;
  userId?: string | null;
  name: string;
  count: number;
  color?: string | null;
};
type MonthlyTheme = {
  id: string;
  label: string;
  count: number;
  people: ThemePerson[];
};
type MonthlyReview = {
  themes: MonthlyTheme[];
  recurringOpen: {
    text: string;
    occurrences: number;
    bounced: boolean;
    firstSeen?: string;
    weeksBack?: number;
    noticedBy: (
      | [string, number]
      | [string, number, string | null, string]
    )[];
  }[];
  upcoming?: { text: string; label: string; daysAhead: number }[];
  forecast?: { weekday: string; count: number; total: number; sentence: string } | null;
  insights: { id: string; kind: string; sentence: string; starter: string }[];
};

export type Props = {
  items: Item[];
  /** Precomputed review; computed from items when omitted. */
  review?: MonthlyReview;
};

function CopyStarterButton({ starter }: { starter: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(starter);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      // Clipboard access denied — the sentence is already on screen.
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="shrink-0 rounded-md border border-zinc-200 px-2 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:focus-visible:outline-zinc-100"
    >
      {copied ? "Copied" : "Copy starter"}
    </button>
  );
}

export default function MonthlyPatterns({ items, review }: Props) {
  const computed = useMemo(
    () => buildMonthlyReview(items) as MonthlyReview,
    [items],
  );
  const resolved = review ?? computed;
  const upcoming = useMemo(() => findUpcoming(items), [items]);
  const forecast = resolved.forecast ?? null;

  const { themes, recurringOpen, insights } = resolved;
  if (themes.length === 0 && recurringOpen.length === 0 && upcoming.length === 0 && !forecast) {
    return null;
  }

  const shownThemes = themes.slice(0, MAX_THEME_BARS);
  const hiddenRecurring = recurringOpen.length - MAX_RECURRING_SHOWN;

  return (
    <div className="flex flex-col gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-900">
      <h3 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
        This month
      </h3>

      {insights.length > 0 && (
        <ul className="flex flex-col gap-2">
          {insights.map((insight) => (
            <li key={insight.id} className="flex items-start justify-between gap-2">
              <p className="flex-1 text-sm">{insight.sentence}</p>
              <CopyStarterButton starter={insight.starter} />
            </li>
          ))}
        </ul>
      )}

      {shownThemes.length > 0 && (
        <ul className="flex flex-col gap-2">
          {shownThemes.map((theme) => (
            <li key={theme.id} className="flex flex-col gap-1">
              <div className="flex items-baseline justify-between text-sm">
                <span>{theme.label}</span>
                <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                  {theme.count}
                </span>
              </div>
              <div
                role="img"
                aria-label={`${theme.label}: ${theme.people
                  .map((person) => `${person.name} ${person.count}`)
                  .join(", ")}`}
                className="flex h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
              >
                {theme.people.map((person) => (
                  <span
                    key={person.key ?? person.name}
                    aria-hidden="true"
                    title={`${person.name}: ${person.count}`}
                    style={{
                      width: `${Math.round((person.count / theme.count) * 100)}%`,
                      backgroundColor: person.color ?? "transparent",
                    }}
                  />
                ))}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {theme.people
                  .map((person) => `${person.name}: ${person.count}`)
                  .join(" · ")}{" "}
                — based on {theme.count} recorded{" "}
                {theme.count === 1 ? "notice" : "notices"} this month.
              </p>
            </li>
          ))}
        </ul>
      )}

      {forecast && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Quiet forecast
          </p>
          <p className="text-sm">{forecast.sentence}</p>
        </div>
      )}

      {upcoming.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            On the horizon
          </p>
          <ul className="flex flex-col gap-1">
            {upcoming.map((entry) => (
              <li key={entry.text} className="text-sm">
                {entry.text}
                <span className="ml-2 whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">
                  &middot; {entry.label}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {recurringOpen.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Keeps coming back
          </p>
          <ul className="flex flex-col gap-1">
            {recurringOpen.slice(0, MAX_RECURRING_SHOWN).map((entry) => (
              <li key={entry.text} className="text-sm">
                <span
                  title={
                    entry.bounced
                      ? "Marked done, then had to be noticed again"
                      : undefined
                  }
                >
                  {entry.text}
                </span>
                <span className="ml-2 whitespace-nowrap text-xs text-zinc-500 dark:text-zinc-400">
                  &times;{entry.occurrences}
                  {typeof entry.weeksBack === "number" &&
                    ` · ${entry.weeksBack} wk`}
                  {" · "}
                  {entry.noticedBy.map(([name]) => name).join(", ")}
                </span>
              </li>
            ))}
          </ul>
          {hiddenRecurring > 0 && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              and {hiddenRecurring} more
            </p>
          )}
        </div>
      )}
    </div>
  );
}
