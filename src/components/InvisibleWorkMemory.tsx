"use client";

import { useEffect, useMemo, useState } from "react";
import {
  detectRecurringWork,
  hasInvisibleWorkToRecall,
  markedDoneByOtherThisWeek,
  reviewStorageKey,
  scoreRecallGuess,
  weekLabel,
  type RecallResult,
  type WorkMemoryPattern,
} from "@/lib/memory";
import { weekKeyOf } from "@/lib/rhythm.mjs";
import type { Item } from "@/lib/types";

type Props = {
  householdId: string;
  userId: string;
  currentName: string;
  items: Item[];
  /**
   * The screen's clock.
   *
   * The panel used to read its own, which meant the week it asked about, the
   * week it printed in its pill and the week it stored its answer under could
   * each be a different one from the review's — and, at a week boundary, from
   * each other. The review and the panel sit on the same screen, so they take
   * the same clock.
   */
  now: Date;
  onReviewChange?: (revealed: boolean) => void;
};

type StoredReview = {
  guess: string;
};

function patternMeta(pattern: WorkMemoryPattern) {
  const times = `${pattern.count} ${pattern.count === 1 ? "time" : "times"}`;
  const weeks = `${pattern.weekCount} ${pattern.weekCount === 1 ? "week" : "weeks"}`;
  return `${times} across ${weeks} · often ${pattern.typicalDay}s`;
}

function PatternList({ patterns }: { patterns: WorkMemoryPattern[] }) {
  if (patterns.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400 dark:text-zinc-500">
          Rhythms showing up
        </p>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Noticed only calls something a rhythm after it has appeared in more than one week.
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {patterns.slice(0, 3).map((pattern) => (
          <li
            key={pattern.id}
            className="flex items-start gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/50"
          >
            <span
              className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{pattern.label}</p>
              <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{patternMeta(pattern)}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ItemBullet({ item }: { item: Item }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-45" aria-hidden="true" />
      <span>{item.text}</span>
    </li>
  );
}

function RevealedReview({
  actual,
  result,
  partnerLabel,
}: {
  actual: Item[];
  result: RecallResult;
  partnerLabel: string;
}) {
  const rememberedCount = result.remembered.length;
  const missedCount = result.missed.length;
  const heading =
    missedCount === 0
      ? "You had the whole shape of it."
      : rememberedCount === 0
        ? "A few quiet things stayed invisible."
        : `${missedCount} quiet ${missedCount === 1 ? "detail" : "details"} were easy to miss.`;

  return (
    <div className="flex flex-col gap-4" aria-live="polite">
      <div className="rounded-lg bg-zinc-50 px-4 py-3 dark:bg-zinc-950">
        <p className="text-base font-semibold">{heading}</p>
        <p className="mt-1 text-sm leading-6 text-zinc-600 dark:text-zinc-400">
          You remembered {rememberedCount} of {actual.length} of the things {partnerLabel} marked done.
          That gap is not a grade — it is the part Noticed is here to remember.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400 dark:text-zinc-500">
            In your memory · {rememberedCount}
          </p>
          {result.remembered.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-2 text-zinc-700 dark:text-zinc-300">
              {result.remembered.map((item) => <ItemBullet key={item.id} item={item} />)}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">Nothing you named matched this week.</p>
          )}
        </div>

        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/30">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
            Easy to miss · {missedCount}
          </p>
          {result.missed.length > 0 ? (
            <ul className="mt-2 flex flex-col gap-2 text-emerald-950 dark:text-emerald-100">
              {result.missed.map((item) => <ItemBullet key={item.id} item={item} />)}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">Nothing was left out of your memory.</p>
          )}
        </div>
      </div>

      {result.extras.length > 0 && (
        <p className="text-xs text-zinc-400 dark:text-zinc-500">
          You also remembered {result.extras.length} {result.extras.length === 1 ? "thing" : "things"} that are not in
          this week&apos;s record. That is useful context too.
        </p>
      )}
    </div>
  );
}

export default function InvisibleWorkMemory({
  householdId,
  userId,
  currentName,
  items,
  now,
  onReviewChange,
}: Props) {
  const patterns = useMemo(() => detectRecurringWork(items, now), [items, now]);
  // Both questions below only read the week from the clock, so they key on
  // the week string rather than on the ticking Date. A new Date every fifteen
  // seconds gave `actual` a new identity on every tick, which re-ran the
  // hydration effect beneath and reset whatever was half-written in the box.
  const currentWeek = weekKeyOf(now);
  const week = useMemo(() => new Date(`${currentWeek}T00:00:00`), [currentWeek]);
  const actual = useMemo(
    () => markedDoneByOtherThisWeek(items, userId, currentName, week),
    [currentName, items, userId, week],
  );
  const [guess, setGuess] = useState("");
  const [savedGuess, setSavedGuess] = useState<string | null>(null);
  const [hydratedReview, setHydratedReview] = useState(false);

  const storageKey = useMemo(() => reviewStorageKey(householdId, userId, week), [householdId, userId, week]);

  // What the household already revealed is derived from the saved answer and
  // the record as it stands, so it keeps up with new rows without touching
  // what is being typed.
  const result = useMemo(
    () => (savedGuess === null ? null : scoreRecallGuess(savedGuess, actual)),
    [actual, savedGuess],
  );

  useEffect(() => {
    let stored: StoredReview | null = null;
    try {
      const raw = window.localStorage.getItem(storageKey);
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      stored =
        parsed &&
        typeof parsed === "object" &&
        "guess" in parsed &&
        typeof parsed.guess === "string"
          ? { guess: parsed.guess }
          : null;
    } catch {
      stored = null;
    }

    // Browser-only review state is restored after hydration, once per week
    // and account — NOT whenever `actual` gets a new identity. Depending on
    // `actual` meant every clock tick and every poll that changed the board
    // set `guess` back to the saved value, erasing a half-typed answer
    // mid-sentence.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGuess(stored?.guess ?? "");
    setSavedGuess(stored?.guess ?? null);
    setHydratedReview(true);
    onReviewChange?.(Boolean(stored));
  }, [onReviewChange, storageKey]);

  function revealReview(event: React.FormEvent) {
    event.preventDefault();
    setSavedGuess(guess);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify({ guess } satisfies StoredReview));
    } catch {
      // A private browsing context can reject storage. The reveal still works
      // for this visit and the board remains usable.
    }
    onReviewChange?.(true);
  }

  if (!hasInvisibleWorkToRecall(items, userId, currentName, now)) {
    return null;
  }

  const partnerNames = Array.from(
    new Set(actual.map((item) => item.resolved_by).filter((name): name is string => Boolean(name))),
  );
  const partnerLabel = partnerNames.length === 1 ? partnerNames[0] : "the other household member";

  return (
    <section
      className="flex w-full flex-col gap-5 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950"
      data-testid="invisible-work-memory"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 12a8.25 8.25 0 0 1 14.1-5.84L20.25 8.5M20.25 8.5V4.75m0 3.75H16.5M20.25 12a8.25 8.25 0 0 1-14.1 5.84L3.75 15.5m0 0v3.75m0-3.75H7.5" />
            </svg>
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-400">
              Invisible work memory
            </p>
            <h2 className="mt-1 text-lg font-semibold">
              {actual.length > 0 && result ? "The work that was easy to miss" : "Notice the rhythm, then test the memory"}
            </h2>
          </div>
        </div>
        <span className="pill">Week of {weekLabel(now)}</span>
      </div>

      {actual.length > 0 ? (
        <>
          {!result ? (
            <form onSubmit={revealReview} className="flex flex-col gap-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3 dark:border-emerald-900 dark:bg-emerald-950/30">
                <p className="text-base font-medium">Before we show what {partnerLabel} marked done…</p>
                <p className="mt-1 text-sm leading-6 text-zinc-600 dark:text-zinc-400">
                  What do you think {partnerLabel} got done this week? A few words per line is enough. This is a
                  memory prompt, not a test.
                </p>
              </div>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="sr-only">What do you think your partner got done this week?</span>
                <textarea
                  value={guess}
                  onChange={(event) => setGuess(event.target.value)}
                  placeholder="school requirements\nreplace household supplies\norganise the upcoming week\nnotice what needs cleaning"
                  rows={4}
                  maxLength={1200}
                  className="field min-h-28 resize-y leading-6"
                  autoComplete="off"
                  data-testid="memory-guess"
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-zinc-400 dark:text-zinc-500">
                  Your answer stays on this device until you choose to reveal the record.
                </p>
                <button type="submit" className="btn btn-primary text-sm" data-testid="reveal-memory">
                  Reveal this week
                </button>
              </div>
            </form>
          ) : (
            <RevealedReview actual={actual} result={result} partnerLabel={partnerLabel} />
          )}
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="max-w-xl text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            After a few weeks, Noticed starts to remember the quiet details that keep your household
            moving. When there is a handled record to compare, it will ask for your memory before
            showing it.
          </p>
          <PatternList patterns={patterns} />
        </div>
      )}

      {actual.length > 0 && patterns.length > 0 && hydratedReview && (
        <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <PatternList patterns={patterns} />
        </div>
      )}
    </section>
  );
}
