"use client";

import {
  decideStudyConsent,
  withdrawStudyConsent,
} from "@/lib/studyConsent.mjs";

function localStorageOrNull(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

type Props = {
  status?: "granted" | "declined" | "undecided";
  enrolled: boolean;
  awaitingPartner?: boolean;
  error?: string | null;
  onDecided: (decision: "granted" | "declined") => void;
  onWithdrawn: () => void | Promise<void>;
};

export default function StudyPanel({
  status,
  enrolled,
  awaitingPartner = false,
  error = null,
  onDecided,
  onWithdrawn,
}: Props) {
  if (!status) return null;

  if (status === "declined") {
    return (
      <section className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm dark:border-zinc-800 dark:bg-zinc-950">
        <p className="text-zinc-500 dark:text-zinc-400">Research study is off.</p>
        <button
          type="button"
          onClick={() => {
            if (decideStudyConsent(localStorageOrNull(), "granted")) {
              onDecided("granted");
            }
          }}
          className="shrink-0 text-xs text-zinc-500 underline hover:text-zinc-700 dark:hover:text-zinc-300"
        >
          Reconsider
        </button>
      </section>
    );
  }

  if (status === "granted") {
    return (
      <section className="flex flex-col gap-2 rounded-lg border border-zinc-200 bg-white px-4 py-3 text-sm dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-center justify-between gap-3">
          <p className="text-zinc-600 dark:text-zinc-400">
            {enrolled
              ? "Research mode is active for this household."
              : awaitingPartner
                ? "You opted in. Research mode starts only if the other household member also opts in."
                : "Research mode is connecting…"}
          </p>
          <button
            type="button"
            onClick={() => {
              if (withdrawStudyConsent(localStorageOrNull())) {
                void onWithdrawn();
              }
            }}
            data-testid="study-leave"
            className="shrink-0 text-xs text-zinc-500 underline hover:text-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:hover:text-zinc-300 dark:focus-visible:outline-zinc-100"
          >
            Leave
          </button>
        </div>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Both household members must opt in before the study changes the review experience.
          Weekly check-ins and participant identity stay on this device.
        </p>
        {error && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{error}</p>}
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-950">
      <p className="font-medium">Help improve the weekly review?</p>
      <p className="text-zinc-600 dark:text-zinc-400">
        If both people opt in, this household receives one of two review styles so the study
        can test whether richer review improves awareness. Your check-ins stay on this device,
        and either person can stop the household study at any time.
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            if (decideStudyConsent(localStorageOrNull(), "granted")) {
              onDecided("granted");
            }
          }}
          data-testid="study-join"
          className="min-h-11 rounded-md bg-zinc-900 px-4 py-2 font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
        >
          Join the study
        </button>
        <button
          type="button"
          onClick={() => {
            if (decideStudyConsent(localStorageOrNull(), "declined")) {
              onDecided("declined");
            }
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
