"use client";

import { useMemo, useState } from "react";
import Disclosure from "@/components/Disclosure";
import InvisibleWorkMemory from "@/components/InvisibleWorkMemory";
import LoadKinds from "@/components/LoadKinds";
import MonthlyPatterns from "@/components/MonthlyPatterns";
import ReviewPulse, { type AwarenessQuiz } from "@/components/ReviewPulse";
import { recordReviewSignal } from "@/lib/signals";
import type { Item } from "@/lib/types";
import {
  buildMonthlyReview,
  makeAwarenessQuestion,
} from "@/lib/patterns.mjs";
import {
  buildConversationPrompt,
  buildWhatComesBack,
  buildWhatHappened,
  buildWhatMaySurfaceNext,
  buildWhatWasInvisible,
} from "@/lib/weeklyReview.mjs";

type Props = {
  /** Confirmed captures, including any still behind the memory check. */
  items: Item[];
  /** Confirmed captures minus memory-hidden ones; nothing inferred may leak. */
  visibleItems: Item[];
  currentName: string;
  currentUserId: string;
  householdId: string;
  userId: string;
  studyArm?: "insight" | "control" | null;
  studyActive?: boolean;
  /** False while a pre-reveal check-in is pending or the study arm says so. */
  insightsAllowed?: boolean;
  onPulsePendingChange?: (pending: boolean) => void;
  onReviewChange?: (revealed: boolean) => void;
};

type Member = { user_id: string; display_name: string };

/**
 * Who the record says exists in this household: the partner is not an
 * assignment target here, just the other stable user id, so attribution
 * resolution keys on ids and same-name partners stay two people.
 */
function membersFromItems(items: Item[], currentUserId: string, currentName: string): Member[] {
  const byId = new Map<string, string>([[currentUserId, currentName]]);
  for (const item of items) {
    if (item.created_by && !byId.has(item.created_by)) {
      byId.set(item.created_by, item.noticed_by);
    }
    if (item.resolved_by_user_id && !byId.has(item.resolved_by_user_id)) {
      byId.set(item.resolved_by_user_id, item.resolved_by ?? "Your partner");
    }
  }
  return [...byId].map(([user_id, display_name]) => ({ user_id, display_name }));
}

function StepHeading({ number, children }: { number: number; children: React.ReactNode }) {
  return (
    <h3 className="text-sm font-semibold text-zinc-600 dark:text-zinc-300">
      <span className="mr-2 text-xs font-normal text-zinc-400 dark:text-zinc-500">{number}</span>
      {children}
    </h3>
  );
}

function weekOfLabel() {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  return `Week of ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" }).format(start)}`;
}

/**
 * The one weekly review.
 *
 * A short guided narrative, not a dashboard: five steps, each of which is
 * allowed to say nothing at all. This replaces what used to be four separate
 * analytics cards — digest, memory, forecast, kinds — which individually made
 * sense and together made the product feel like it was constantly analysing
 * the household. Silence is the correct answer whenever the evidence is thin.
 */
export default function WeeklyReview({
  items,
  visibleItems,
  currentName,
  currentUserId,
  householdId,
  userId,
  studyArm = null,
  studyActive = false,
  insightsAllowed = true,
  onPulsePendingChange,
  onReviewChange,
}: Props) {
  const members = useMemo(
    () => membersFromItems(items, currentUserId, currentName),
    [currentName, currentUserId, items],
  );
  const happened = useMemo(() => buildWhatHappened(items), [items]);
  const invisible = useMemo(() => buildWhatWasInvisible(visibleItems, members), [members, visibleItems]);
  const comingBack = useMemo(() => buildWhatComesBack(visibleItems), [visibleItems]);
  const nextUp = useMemo(() => buildWhatMaySurfaceNext(visibleItems), [visibleItems]);
  const conversation = useMemo(() => buildConversationPrompt(visibleItems), [visibleItems]);
  const review = useMemo(() => buildMonthlyReview(visibleItems), [visibleItems]);
  const quiz = useMemo(
    () => makeAwarenessQuestion(review, currentName, currentUserId) as AwarenessQuiz,
    [currentName, currentUserId, review],
  );

  const [pulsePending, setPulsePending] = useState(true);
  const handlePulsePendingChange = (pending: boolean) => {
    setPulsePending(pending);
    onPulsePendingChange?.(pending);
  };

  // Intentional engagement, not a mount. The review is entered by pressing
  // "Review this week" and left by reaching its end, so those two signals
  // mean a person did something — a remount, hydration, or scrolling past the
  // card records nothing. Both are idempotent per week on the server, so a
  // double click or a retried request cannot inflate engagement.
  const [reviewEntered, setReviewEntered] = useState(false);

  function startReview() {
    setReviewEntered(true);
    recordReviewSignal(householdId, "weekly_review_opened");
  }

  function finishReview() {
    setReviewEntered(false);
    recordReviewSignal(householdId, "weekly_review_completed");
  }

  if (!happened.hasData) {
    return (
      <section
        aria-labelledby="weekly-review-title"
        className="flex w-full flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
      >
        <h2 id="weekly-review-title" className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
          Weekly review
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          The review takes shape as the week does. Capture a few things as they
          come up, and this becomes a short look back — not a score, just what
          the two of you carried.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="weekly-review-title"
      className="flex w-full flex-col gap-6 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="weekly-review-title" className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
          Weekly review
        </h2>
        <span className="pill">{weekOfLabel()}</span>
      </div>

      {!reviewEntered ? (
        /* The entry point. Collapsed by default so the board stays the daily
           surface and the review reads as something you sit down with — which
           is also what makes "opened" mean a person chose to. */
        <div className="flex flex-col gap-3">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {happened.headline}
          </p>
          <button
            type="button"
            onClick={startReview}
            className="min-h-11 self-start rounded-md bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
          >
            Review this week
          </button>
        </div>
      ) : (
        <>
      
      <div className="flex flex-col gap-2">
        <StepHeading number={1}>What happened</StepHeading>
        <p className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">{happened.headline}</p>
        {happened.stillOpen > 0 && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {happened.stillOpen} still {happened.stillOpen === 1 ? "is" : "are"} open.
          </p>
        )}
        {happened.themes.length > 0 && (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Mostly {happened.themes.map((theme) => theme.label.toLowerCase()).join(" and ")}.
          </p>
        )}
      </div>

      {insightsAllowed && (
        <div className="flex flex-col gap-3">
          <StepHeading number={2}>What may have been invisible</StepHeading>
          {invisible.observations.map((observation) => (
            <p key={observation.id} className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">
              {observation.sentence}
            </p>
          ))}
          {invisible.attributionSummary && (
            <p className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">
              {invisible.attributionSummary}
            </p>
          )}
          <InvisibleWorkMemory
            householdId={householdId}
            userId={userId}
            currentName={currentName}
            items={items}
            onReviewChange={onReviewChange}
          />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <StepHeading number={3}>What keeps coming back</StepHeading>
        {comingBack.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Nothing has needed remembering twice yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {comingBack.map((rhythm) => (
              <li key={rhythm.id} className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">
                {rhythm.sentence}
                {rhythm.stillOpen > 0 && (
                  <span className="ml-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                    {rhythm.bounced ? "and keeps coming back without sticking" : "still open"}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {insightsAllowed && (
        <div className="flex flex-col gap-2">
          <StepHeading number={4}>What may surface next</StepHeading>
          {nextUp.length === 0 ? (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Nothing is regular enough to look ahead to yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {nextUp.map((entry) => (
                <li key={entry.id} className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">
                  {entry.sentence}
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            A heads-up from your own history. Nothing is assigned, added, or sent.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <StepHeading number={5}>A conversation prompt</StepHeading>
        <p className="text-base leading-7 text-zinc-800 dark:text-zinc-200">
          {conversation.sentence}
        </p>
      </div>

      <ReviewPulse
        quiz={quiz}
        onPendingChange={handlePulsePendingChange}
        householdId={householdId}
        userId={userId}
      />

      {/* Longer-term patterns are deliberately not part of the weekly
          narrative: they need weeks of history and most weeks nobody needs
          them. They stay available one disclosure away. */}
      {!pulsePending && (!studyActive || studyArm === "insight") && (
        <Disclosure
          title="Patterns over time"
          hint="Monthly patterns and the kinds of work, once there is enough history"
        >
          <MonthlyPatterns items={visibleItems} review={review} />
          <LoadKinds items={visibleItems} />
        </Disclosure>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          No score, no leaderboard — just what showed up this week. No
          assignments, no due dates, no badges.
        </p>
        {/* The review's clear end. Reaching it is what "completed" means —
            not a check-in answer, not scrolling past. */}
        <button
          type="button"
          onClick={finishReview}
          className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
        >
          Done with this week
        </button>
      </div>
        </>
      )}
    </section>
  );
}
