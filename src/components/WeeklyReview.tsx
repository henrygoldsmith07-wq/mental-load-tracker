"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useClock } from "@/lib/ClockProvider";
import Disclosure from "@/components/Disclosure";
import InvisibleWorkMemory from "@/components/InvisibleWorkMemory";
import { hasInvisibleWorkToRecall } from "@/lib/memory";
import LoadKinds from "@/components/LoadKinds";
import MonthlyPatterns from "@/components/MonthlyPatterns";
import ReviewPulse, { type AwarenessQuiz } from "@/components/ReviewPulse";
import { recordReviewSignal } from "@/lib/signals";
import {
  finishReview as persistReviewFinished,
  isWeekFinished,
  isWeekOpen,
  openReview as persistReviewOpened,
  pruneReviewProgress,
  readReviewProgress,
  reviewProgressStorageKey,
  type ReviewProgress,
} from "@/lib/reviewProgress.mjs";
import type { Item } from "@/lib/types";
import type { ResponsibilityCarryState } from "@/lib/items";
import {
  buildMonthlyReview,
  makeAwarenessQuestion,
} from "@/lib/patterns.mjs";
import {
  buildConversationPrompt,
  buildNextWeekChange,
  buildRedistribution,
  buildWhatComesBack,
  buildWhatHappened,
  buildWhatIsStillOpen,
  buildWhatMaySurfaceNext,
  buildWhatWasInvisible,
  type NextWeekChange,
} from "@/lib/weeklyReview.mjs";
import { weekKeyOf } from "@/lib/rhythm.mjs";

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
  /**
   * Say something, in words, on the board's live region.
   *
   * The review is the product, and it opens and closes itself: the button
   * that opens it is replaced by the review, and the button that ends it is
   * replaced by the entry point again. Both times the focused element is
   * removed from the page, which is to say the person's place in it is lost.
   * So the review says what just happened, rather than leaving a screen-reader
   * user to discover it.
   */
  onAnnounce?: (text: string) => void;
  /**
   * Put the caret in the capture box.
   *
   * The review stands down on a clear board, and its way back in is the same
   * box everything else on the board uses. Without this the stand-down is a
   * paragraph with no way to act on it.
   */
  onFocusCapture?: () => void;
  /**
   * Standing responsibilities somebody has said are on them.
   *
   * Not optional in practice. Without these the closing step would suggest
   * changing a responsibility that a household had *already agreed about* —
   * asking two people to renegotiate something they settled, which is worse
   * than saying nothing. They also enable the one candidate about putting
   * something down, so an empty list quietly deletes half the feature.
   */
  carries: ResponsibilityCarryState[];
  /** Carries can be released from here, not only from the board panel. */
  onReleaseCarry?: (label: string) => void;
  carryBusyLabels?: ReadonlySet<string>;
  /**
   * Who belongs to this household, from the membership table.
   *
   * Optional only so older call sites keep working; the board always passes it.
   * It decides HOW MANY people there are. `membersFromItems` below cannot: it
   * scans the item record, so a partner who joined and has not captured
   * anything appears in no row, and a two-person household reads as one. That
   * silently switched off every comparative insight — including drift, which
   * is deliberately gated on a household of two — for exactly the households
   * where one person does all the noticing.
   */
  roster?: Member[];
};

type Member = { user_id: string; display_name: string };

/**
 * Who the record says exists in this household: the partner is not an
 * assignment target here, just the other stable user id, so attribution
 * resolution keys on ids and same-name partners stay two people.
 *
 * NOTE ON WHAT THIS CAN AND CANNOT ANSWER. It reads the item record, so it
 * knows the people who have captured or closed something — and nothing about a
 * partner who has joined and not yet done either. It is therefore the right
 * source for NAMES (a `noticed_by` is the spelling a person chose for
 * themselves) and the wrong source for the COUNT. Anything gated on "does this
 * household have two people" must use the roster instead; see `resolveMembers`.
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

/**
 * The household's people, for anything that gates on how many there are.
 *
 * The roster (membership table) decides who exists; the item record only
 * improves the spelling of names it has actually seen. Without this split the
 * product's comparative insights were switched off by the very asymmetry they
 * exist to surface: one person noticing everything means the other appears in
 * no row, which read as "household of one", which is precisely the case
 * `detectDrift` refuses to speak about.
 *
 * Falls back to the item-record derivation when no roster has loaded yet, so
 * the review degrades to its previous behaviour rather than to silence — but
 * never invents a second person.
 */
function resolveMembers(
  roster: Member[] | undefined,
  items: Item[],
  currentUserId: string,
  currentName: string,
): Member[] {
  const derived = membersFromItems(items, currentUserId, currentName);
  if (!roster || roster.length === 0) return derived;

  const byId = new Map<string, Member>();
  for (const person of roster) {
    if (person?.user_id) byId.set(person.user_id, { ...person });
  }
  // The viewer is always present, whatever the roster says.
  if (!byId.has(currentUserId)) {
    byId.set(currentUserId, { user_id: currentUserId, display_name: currentName });
  }
  // Fill in spellings the roster lacks, but never add people it does not have.
  for (const person of derived) {
    const existing = byId.get(person.user_id);
    if (existing && !existing.display_name && person.display_name) {
      existing.display_name = person.display_name;
    }
  }
  return [...byId.values()];
}

function StepHeading({ number, children }: { number: number; children: React.ReactNode }) {
  return (
    <h3 className="text-sm font-semibold text-zinc-600 dark:text-zinc-300">
      {/* The number and the question used to touch in the DOM, so the
          heading's text began "1What happened" — copy it and the two words
          arrive welded together, and any text match for the question has to
          account for it. A space between them costs nothing and fixes both. */}
      <span className="mr-2 text-xs font-normal text-zinc-400 dark:text-zinc-500">{number}</span>{" "}
      {children}
    </h3>
  );
}

/**
 * The week the review is about, from the screen's clock.
 *
 * It used to read the system clock for itself, which meant the label could
 * name a different week than the steps below it described — the one thing
 * this screen is not allowed to do. The week itself is read from the one
 * definition (`weekKeyOf`), so this label cannot name a different week than
 * the engine the steps below it are built from.
 */
function weekOfLabel(now: Date) {
  const start = new Date(`${weekKeyOf(now)}T00:00:00`);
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
  onAnnounce,
  onFocusCapture,
  carries,
  onReleaseCarry,
  carryBusyLabels,
  roster,
}: Props) {
  const members = useMemo(
    () => resolveMembers(roster, items, currentUserId, currentName),
    [currentName, currentUserId, items, roster],
  );
  // One clock for every step on this screen, so two steps cannot disagree about
  // the same history when they cross a week or month boundary — and never a
  // stale one, which is what made freshly captured rows look future-dated and
  // get dropped as clock-skewed. See `useClock`.
  const now = useClock();
  const happened = useMemo(() => buildWhatHappened(items, now), [items, now]);
  const stillOpen = useMemo(() => buildWhatIsStillOpen(visibleItems, now, carries), [carries, now, visibleItems]);
  const invisible = useMemo(
    () => buildWhatWasInvisible(visibleItems, members, now, carries),
    [carries, members, visibleItems, now],
  );
  const comingBack = useMemo(() => buildWhatComesBack(visibleItems, now), [visibleItems, now]);
  const nextUp = useMemo(() => buildWhatMaySurfaceNext(visibleItems, now), [visibleItems, now]);
  const conversation = useMemo(
    () => buildConversationPrompt(visibleItems, now, carries),
    [carries, now, visibleItems],
  );
  const redistribution = useMemo(() => buildRedistribution(visibleItems, now, carries), [carries, now, visibleItems]);
  // The closing step. It needs `carries` for two reasons, both of which were
  // broken while this passed `[]`: a responsibility somebody has already said
  // is on them is settled and must not be proposed for change, and the one
  // candidate about *putting something down* is drawn entirely from the
  // viewer's own carries. It needs `members` for the same reason step 3 does:
  // the candidates drawn from drift are comparative, and a comparative claim
  // about a household of one would be inventing a second person.
  const nextWeek = useMemo(
    () =>
      buildNextWeekChange(visibleItems, carries, {
        now,
        members: members ?? [],
        viewerId: currentUserId,
      }) as NextWeekChange,
    [carries, currentUserId, members, now, visibleItems],
  );
  // `members` must reach the monthly review too. Without it
  // `createDoerResolver(null)` yields no partner id, so `canComparePeople` can
  // never become true: the monthly panel silently drops its `attributed-doing`
  // insight and the awareness probe never fires — while step 3 on this same
  // screen, which does receive members, prints the attribution sentence. One
  // screen, two verdicts about one household. Both now derive from the same
  // roster and the same clock. `carries` reaches it for the same reason: a
  // responsibility somebody has already said is on them is settled, so the
  // monthly patterns and step 3 must not call it unresolved.
  const review = useMemo(
    () => buildMonthlyReview(visibleItems, now, members, carries),
    [carries, members, visibleItems, now],
  );
  const quiz = useMemo(
    () => makeAwarenessQuestion(review, currentName, currentUserId) as AwarenessQuiz,
    [currentName, currentUserId, review],
  );

  const [pulsePending, setPulsePending] = useState(true);
  const handlePulsePendingChange = (pending: boolean) => {
    setPulsePending(pending);
    onPulsePendingChange?.(pending);
  };

  // Whether this week's review has been opened and finished, remembered across
  // reloads. This used to be plain component state, which meant a reload
  // mid-review dropped you back at the entry button with your place lost, and a
  // week you had already worked through looked identical to one you had never
  // started. A ritual that forgets you finished it is one you stop doing.
  //
  // Local-only, per the module's header: this is about this device's experience
  // of the review, not a fact about the household.
  const progressKey = useMemo(
    () => reviewProgressStorageKey(householdId, userId),
    [householdId, userId],
  );
  const [progress, setProgress] = useState<ReviewProgress>({});
  const [progressReady, setProgressReady] = useState(false);

  useEffect(() => {
    try {
      const storage = window.localStorage;
      const stored = readReviewProgress(storage, progressKey);
      const pruned = pruneReviewProgress(stored, now);
      // Browser-only storage read; must happen after hydration. No signal here:
      // a mount is not engagement.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setProgress(pruned);
    } catch {
      setProgress({});
    }
    setProgressReady(true);
    // `now` is read once at mount on purpose: pruning is a mount-time cleanup,
    // and re-running on every clock tick would re-read storage over in-memory
    // progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressKey]);

  // Derived, not stored: the week boundary is the only thing that decides
  // whether yesterday's "done" still counts, so nothing has to expire it.
  const reviewEntered = progressReady && isWeekOpen(progress, now);
  const weekFinished = progressReady && isWeekFinished(progress, now);

  function startReview() {
    // The button that opens the review is about to be replaced by the review,
    // so the person's place on the page goes with it. Remember that this was
    // deliberate, so the effect below can put them somewhere sensible.
    pendingFocus.current = "open";
    setProgress((current) => {
      try {
        return persistReviewOpened(window.localStorage, now, progressKey);
      } catch {
        return current;
      }
    });
    recordReviewSignal(householdId, "weekly_review_opened");
  }

  function handleFinishReview() {
    // The same in reverse: finishing collapses the review back to the entry
    // point, and the button that was pressed goes with it.
    pendingFocus.current = "finish";
    setProgress((current) => {
      try {
        return persistReviewFinished(window.localStorage, now, progressKey);
      } catch {
        return current;
      }
    });
    recordReviewSignal(householdId, "weekly_review_completed");
  }

  /**
   * Keep the person's place in the review.
   *
   * Opening the review replaces the button with the review, and finishing it
   * replaces the review with the button again. Whichever element had the
   * focus is removed from the page, and a browser then drops the focus to
   * the top of the document — so a keyboard user is sent back to the top of
   * the board, and a screen-reader user is told nothing at all about the
   * thing they just asked for.
   *
   * So the focus is moved deliberately, and what happened is said out loud.
   *
   * Only a deliberate act moves it. Reopening a page mid-review must not
   * yank the focus to the bottom of the board, so the effect is armed by the
   * click and not by the state.
   */
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const entryButtonRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"open" | "finish" | null>(null);

  useEffect(() => {
    if (pendingFocus.current === "open" && reviewEntered) {
      pendingFocus.current = null;
      reviewHeadingRef.current?.focus();
      onAnnounce?.(
        `${weekOfLabel(now)}. The last step asks what should change next week.`,
      );
    } else if (pendingFocus.current === "finish" && !reviewEntered) {
      pendingFocus.current = null;
      entryButtonRef.current?.focus();
      onAnnounce?.(
        "Review finished. Nothing was stored about what you decided — you can open it again whenever it is useful.",
      );
    }
  }, [now, onAnnounce, reviewEntered]);

  // A quiet week is not the same as a clear board. Hiding the whole review
  // whenever nothing was captured this week also hid every unresolved item
  // from earlier weeks — which is precisely when the household most needs to
  // see what is still open. The review now exists whenever there is anything
  // open, and only stands down when the board is genuinely clear.
  if (!happened.hasData && !stillOpen.hasAnything) {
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
        {/* The stand-down is a "not yet", not a dead end. The paragraph above
            asks the reader to capture something, so the way to do that is
            right here: one control that puts the caret in the capture box.
            Without it the product's centrepiece ends in a sentence, and the
            first thing a new household reads on the board is a description of
            a ritual it cannot yet open. */}
        {onFocusCapture && (
          <button
            type="button"
            onClick={onFocusCapture}
            data-testid="review-capture-prompt"
            className="min-h-11 self-start rounded-md border border-zinc-300 px-4 text-sm font-medium transition hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:hover:bg-zinc-800 dark:focus-visible:outline-zinc-100"
          >
            Capture a few things
          </button>
        )}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="weekly-review-title"
      className="flex w-full flex-col gap-6 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="weekly-review-title"
          ref={reviewHeadingRef}
          tabIndex={-1}
          className="text-sm font-semibold text-zinc-500 dark:text-zinc-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100"
        >
          Weekly review
        </h2>
        <span className="text-xs text-zinc-500 dark:text-zinc-400">
          {weekOfLabel(now)}
        </span>
      </div>

      {!reviewEntered ? (
        /* The entry point. Collapsed by default so the board stays the daily
           surface and the review reads as something you sit down with — which
           is also what makes "opened" mean a person chose to.

           When the week has already been finished, it says so rather than
           presenting an identical button. A household that did the ritual and
           came back to find no trace of having done it has been told the
           ritual did not count. */
        <div className="flex flex-col gap-3">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {happened.headline ?? stillOpen.sentence}
          </p>
          {weekFinished && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400" data-testid="review-finished">
              You went through this week&apos;s review. Nothing is stored about
              what you decided — you can open it again whenever it is useful.
            </p>
          )}
          <button
            type="button"
            ref={entryButtonRef}
            onClick={startReview}
            className="min-h-11 self-start rounded-md bg-zinc-900 px-4 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
          >
            {weekFinished ? "Open it again" : "Review this week"}
          </button>
        </div>
      ) : (
        <>
      
      {happened.headline ? (
        <div className="flex flex-col gap-2">
          <StepHeading number={1}>What happened</StepHeading>
          <p className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">{happened.headline}</p>
          {happened.thisWeekOpen > 0 && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {happened.thisWeekOpen} from this week {happened.thisWeekOpen === 1 ? "is" : "are"} still open.
            </p>
          )}
          {happened.themes.length > 0 && (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              Mostly {happened.themes.map((theme) => theme.label.toLowerCase()).join(" and ")}.
            </p>
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <StepHeading number={2}>What is still open</StepHeading>
        {stillOpen.sentence ? (
          <>
            <p className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">
              {stillOpen.sentence}
            </p>
            {stillOpen.unheldPreview.length > 0 && (
              <ul className="flex flex-col gap-1">
                {stillOpen.unheldPreview.map((row) => (
                  <li key={row.id} className="text-sm leading-6 text-zinc-600 dark:text-zinc-400">
                    {row.text}
                    {/* A margin separates these two on screen and nothing
                        separates them in the text, so the row read and copied
                        as "The bins were out on Tuesday· open since this
                        week". The space is for the text; the margin still does
                        the drawing. */}
                    {row.agePhrase && (
                      <>
                        {" "}
                        <span className="ml-1.5 text-xs text-zinc-500 dark:text-zinc-500">
                          · open {row.agePhrase}
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {stillOpen.unheldPreview.length > 0 && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Anyone can put their name against something on the board. Nobody
                can put it on anyone else.
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Nothing is open right now.
          </p>
        )}
      </div>

      {insightsAllowed && (
        <div className="flex flex-col gap-3">
          <StepHeading number={3}>What may have been invisible</StepHeading>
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
            now={now}
            onReviewChange={onReviewChange}
          />
          {/* A step that renders its heading over nothing at all is a hole in
              the narrative. Every other step says something when the evidence
              is thin — "Nothing is open right now", "Nothing has needed
              remembering twice yet" — and this one used to be the exception:
              the memory panel decides for itself whether it has anything to
              ask, so the step could end in silence. The sentence says what the
              record can and cannot see, and never claims that nothing was
              missed — only that nothing looks missed. */}
          {!invisible.hasAnything &&
            !hasInvisibleWorkToRecall(items, userId, currentName, now) && (
              <p className="text-sm text-zinc-500 dark:text-zinc-400">
                Nothing looks like it went unnoticed yet.
              </p>
            )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        <StepHeading number={4}>What keeps coming back</StepHeading>
        {comingBack.length === 0 ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            Nothing has needed remembering twice yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {comingBack.map((rhythm) => (
              <li key={rhythm.id} className="text-sm leading-6 text-zinc-700 dark:text-zinc-300">
                {rhythm.sentence}
                {/* Same welding as step 2, and worse here: the suffix begins
                    with a word, not a bullet, so the row read as one run-on
                    ("Bins go out tonightand keeps coming back without
                    sticking"). */}
                {rhythm.stillOpen > 0 && (
                  <>
                    {" "}
                    <span className="ml-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                      {rhythm.bounced ? "and keeps coming back without sticking" : "still open"}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {insightsAllowed && (
        <div className="flex flex-col gap-2">
          <StepHeading number={5}>What may surface next</StepHeading>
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
        <StepHeading number={6}>A conversation prompt</StepHeading>
        <p className="text-base leading-7 text-zinc-700 dark:text-zinc-200">
          {conversation.sentence}
        </p>
        {redistribution && (
          <p className="text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            {redistribution.sentence}
          </p>
        )}
      </div>

      {/* The optional check-in. It asks the household to rate the week, and it
          asks it in the middle of a review whose whole point is to end on a
          decision — so it used to sit between the closing question and the
          button that closes the week, which put a rating scale between the
          ritual's last word and its finish. It sits here instead: after the
          conversation prompt, which is the part of the week it is about, and
          before the question the review ends on. */}
      <ReviewPulse
        quiz={quiz}
        onPendingChange={handlePulsePendingChange}
        householdId={householdId}
        userId={userId}
      />

      {/* The closing step. Everything above this point is descriptive; this is
          the only part of the review that asks for a decision, which is what
          turns a report card into a ritual. It sits after the conversation
          prompt and before the end-of-review control, because the natural place
          to answer it is while the conversation is still fresh. */}
      <div className="flex flex-col gap-2" data-testid="next-week-change">
        <StepHeading number={7}>What should we change next week?</StepHeading>
        <p className="text-base leading-7 text-zinc-700 dark:text-zinc-200">
          {nextWeek.sentence}
        </p>
        {nextWeek.candidates.length > 0 ? (
          <ul className="mt-1 flex flex-col gap-2">
            {nextWeek.candidates.map((candidate) => (
              <li
                key={candidate.id}
                data-testid="next-week-candidate"
                className="rounded-lg border border-zinc-200 px-3 py-2.5 dark:border-zinc-800"
              >
                <p className="text-sm font-medium">{candidate.label}</p>
                {/* The evidence travels with the suggestion. A bare list of
                    things to do would read as instructions, which is the one
                    voice this product does not have. */}
                <p className="mt-0.5 text-sm text-zinc-600 dark:text-zinc-400">
                  {candidate.because}
                </p>
                {/* Only a release candidate is actionable here. The carry
                    candidates point at something nobody has claimed, and
                    claiming it is a per-item or per-responsibility decision made
                    where that thing lives — the board and the drift panel. A
                    button on the item row that is not the item's own row would
                    be a second, conflicting place to do the same thing. */}
                {candidate.action === "release" && onReleaseCarry ? (
                  <button
                    type="button"
                    data-testid="next-week-release"
                    disabled={carryBusyLabels?.has(candidate.label)}
                    onClick={() => onReleaseCarry(candidate.label)}
                    className="mt-2 min-h-11 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium disabled:opacity-50 dark:border-zinc-700"
                  >
                    {carryBusyLabels?.has(candidate.label)
                      ? "Putting it down…"
                      : "Put this down"}
                  </button>
                ) : (
                  <p className="mt-1 text-xs text-zinc-500">
                    {candidate.action === "release"
                      ? "If it has genuinely stopped, you can put it down."
                      : "If you want it, say so. Nobody else can put it on you."}
                  </p>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>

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
          onClick={handleFinishReview}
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
