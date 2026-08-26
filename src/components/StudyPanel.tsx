"use client";

import {
  decideStudyConsent,
  withdrawStudyConsent,
} from "@/lib/studyConsent.mjs";

type Props = {
  /** undefined until the client has read local storage after hydration. */
  status?: "granted" | "declined" | "undecided";
  enrolled: boolean;
  onDecided: (decision: "granted" | "declined") => void;
  onWithdrawn: () => void;
};

export default function StudyPanel({
  status,
  enrolled,
  onDecided,
  onWithdrawn,
}: Props) {
  if (!status || status === "declined") return null;

  if (status === "granted") {
    return (
      <section className="flex flex-col gap-1 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between gap-3">
          <p className="text-zinc-600 dark:text-zinc-400">
            {enrolled
              ? "Research mode is on for this household."
              : "Research mode is on for this household — connecting…"}
          </p>
          <button
            type="button"
            onClick={() => {
              withdrawStudyConsent(window.localStorage);
              onWithdrawn();
            }}
            data-testid="study-leave"
            className="shrink-0 text-xs text-zinc-500 underline hover:text-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:hover:text-zinc-300 dark:focus-visible:outline-zinc-100"
          >
            Leave
          </button>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Weekly check-ins stay on this device. Leaving stops your device from
          taking part; the household&apos;s assigned review style does not
          change.
        </p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950">
      <p className="font-medium">Help improve the weekly review?</p>
      <p className="text-zinc-600 dark:text-zinc-400">
        Joining randomly gives this household one of two review styles for the
        study, so we can learn whether the richer review actually helps
        awareness. Your answers stay on this device unless you export them
        yourself, and you can leave anytime.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            decideStudyConsent(window.localStorage, "granted");
            onDecided("granted");
          }}
          data-testid="study-join"
          className="min-h-11 rounded-md bg-zinc-900 px-4 py-2 font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
        >
          Join the study
        </button>
        <button
          type="button"
          onClick={() => {
            decideStudyConsent(window.localStorage, "declined");
            onDecided("declined");
          }}
          data-testid="study-decline"
          className="min-h-11 rounded-md border border-zinc-300 px-4 py-2 font-medium transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:hover:bg-zinc-900 dark:focus-visible:outline-zinc-100"
        >
          Not now
        </button>
      </div>
    </section>
  );
}
