"use client";

import { useEffect, useMemo, useState } from "react";
import { useClock } from "@/lib/ClockProvider";
import {
  PULSE_SCALE,
  formatPulseHistory,
  needsPulse,
  readPulseRecords,
  recordReviewOpened,
  reviewPulseStorageKey,
  skipCheckIn,
  submitCheckIn,
  summarizePulse,
} from "@/lib/reviewPulse.mjs";
import { scoreAwarenessAnswer } from "@/lib/patterns.mjs";
import { recordReviewSignal } from "@/lib/signals";

type PulseRecords = {
  week: string;
  openedAt?: string;
  clarity?: number;
  followThrough?: number;
  awarenessCorrect?: boolean | null;
}[];

export type AwarenessQuiz = {
  type?: string;
  questionVersion?: string;
  id: string;
  prompt: string;
  options: { id: string; label: string }[];
  correctId: string;
} | null;

const QUESTIONS = [
  { key: "clarity" as const, text: "I have a clear picture of what my partner is carrying." },
  { key: "followThrough" as const, text: "Things we noticed actually got done." },
];

export default function ReviewPulse({
  quiz,
  onPendingChange,
  householdId,
  userId,
}: {
  quiz?: AwarenessQuiz;
  onPendingChange?: (pending: boolean) => void;
  householdId: string;
  userId: string;
}) {
  const [ready, setReady] = useState(false);
  const [records, setRecords] = useState<PulseRecords>([]);
  const [dismissed, setDismissed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [quizAnswered, setQuizAnswered] = useState(false);
  const [quizChoice, setQuizChoice] = useState<string | null>(null);
  // Local-only until BOTH self-reports exist — missing stays null, never 0.
  const [clarity, setClarity] = useState<number | null>(null);
  const [followThrough, setFollowThrough] = useState<number | null>(null);
  // The screen's clock, the same Date object the review around this panel
  // reads. The pulse is keyed on the week, so a second clock could stamp the
  // check-in or the skip against a different week than the one on screen.
  const now = useClock();
  const storageKey = useMemo(
    () => reviewPulseStorageKey(householdId, userId),
    [householdId, userId],
  );

  useEffect(() => {
    try {
      const storage = window.localStorage;
      recordReviewOpened(storage, now, storageKey);
      // Browser-only storage read; must happen after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRecords(readPulseRecords(storage, storageKey) as PulseRecords);
    } catch {
      // Storage unavailable — the optional pulse stays hidden.
      setDismissed(true);
      setRecords([]);
    }
    // Deliberately NO signal here. Mounting is not engagement: this component
    // renders whenever the board does. "Weekly review opened" is recorded at
    // the review's own entry control instead (see WeeklyReview).
    setReady(true);
    // `now` is read once at mount on purpose: "the review was opened" is a
    // mount-time fact for the week the screen is showing. Re-running on every
    // clock tick would stamp a new week as opened while the review is still
    // the old week's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  const ask = useMemo(
    () => ready && !dismissed && needsPulse(records, now),
    [ready, dismissed, records, now],
  );
  const summary = useMemo(() => summarizePulse(records), [records]);

  useEffect(() => {
    if (ready) onPendingChange?.(ask);
  }, [ask, onPendingChange, ready]);

  function answer(key: "clarity" | "followThrough", value: number) {
    // Selection is temporary component state; nothing persists until an
    // atomic submit with BOTH self-reports.
    if (key === "clarity") setClarity(value);
    else setFollowThrough(value);
  }

  function deferWeek() {
    try {
      setRecords(
        skipCheckIn(window.localStorage, now, storageKey) as PulseRecords,
      );
    } catch {
      setDismissed(true);
    }
  }

  const bothAnswered = clarity !== null && followThrough !== null;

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
    const showQuiz = quiz != null && !quizAnswered;
    return (
      <div className="flex flex-col gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-900">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            Optional check-in
          </h3>
          <button
            type="button"
            onClick={deferWeek}
            className="min-h-11 px-2 -mx-2 -my-1 text-xs text-zinc-500 underline hover:text-zinc-700 dark:hover:text-zinc-300"
          >
            Not this week
          </button>
        </div>
        {showQuiz ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm">{quiz.prompt}</legend>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              From memory — the month&apos;s detail stays hidden until after.
            </p>
            <div className="flex flex-col gap-1.5" role="group">
              {quiz.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    setQuizChoice(option.id);
                    setQuizAnswered(true);
                  }}
                  className="min-h-11 rounded-md border border-zinc-200 px-3 py-2 text-left text-sm text-zinc-700 transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-900 dark:focus-visible:outline-zinc-100"
                >
                  {option.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setQuizAnswered(true)}
              className="min-h-11 self-start px-2 -mx-2 text-xs text-zinc-500 underline hover:text-zinc-700 dark:hover:text-zinc-300"
            >
              Prefer not to answer this one
            </button>
          </fieldset>
        ) : (
          <>
            {QUESTIONS.map((question) => (
              <fieldset key={question.key} className="flex flex-col gap-1.5">
                <legend className="text-sm">{question.text}</legend>
                {/* Toggle buttons, not radios. This announced as a radio group with no
                    arrow-key handling, so a screen-reader user was told to use
                    arrow keys and could not. `aria-pressed` in a plain group is
                    the same interaction model as the attribution chips on the
                    board, so the product no longer has two chip groups that
                    behave differently. The legend already carries the question,
                    so repeating it in aria-label announced it twice. */}
                <div className="flex flex-wrap gap-1.5">
                  {PULSE_SCALE.map((label, value) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={
                        (question.key === "clarity"
                          ? clarity
                          : followThrough) === value
                      }
                      onClick={() => answer(question.key, value)}
                      aria-label={label}
                      className={`min-h-11 rounded-md border px-3 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${
                        (question.key === "clarity" ? clarity : followThrough) === value
                          ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                          : "border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
            <button
              type="button"
              disabled={!bothAnswered}
              onClick={() => {
                try {
                  const next = submitCheckIn(
                    window.localStorage,
                    {
                      clarity: clarity ?? 0,
                      followThrough: followThrough ?? 0,
                      awareness:
                        quiz === undefined
                          ? undefined
                          : {
                              offered: quiz != null,
                              correct: scoreAwarenessAnswer(
                                quiz ?? null,
                                quizChoice,
                              ),
                              type: quiz?.type,
                              version: quiz?.questionVersion,
                            },
                    },
                    now,
                    storageKey,
                  );
                  setRecords(next as PulseRecords);
                  // The optional check-in has its own event: submitting it is
                  // not "the weekly review was completed" and must not stand
                  // in for that. Never the answers themselves.
                  recordReviewSignal(householdId, "weekly_check_in_answered");
                } catch {
                  // Unreachable while the button is gated on bothAnswered.
                }
              }}
              className="self-start min-h-11 rounded-md bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
            >
              Submit check-in
            </button>
            {!bothAnswered && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Answer both to record this check-in. The week is finished by
                the button at the end of the review, not by this.
              </p>
            )}
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Stays on this device and is kept separate for this household
              account. Noticed records only that a check-in happened — never
              your answers, and never anything about the captures themselves.
            </p>
          </>
        )}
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
          className="min-h-11 shrink-0 rounded-md border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          {copied ? "Copied" : "Copy history"}
        </button>
      </div>
    );
  }

  return null;
}
