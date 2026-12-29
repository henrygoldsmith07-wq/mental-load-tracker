"use client";

import BoardFilterBar, {
  filterBoardItems,
  isBoardFilterActive,
  type BoardFilter,
} from "@/components/BoardFilter";
import CaptureBar from "@/components/CaptureBar";
import BoardHeadline from "@/components/BoardHeadline";
import DeleteAccountPanel from "@/components/DeleteAccountPanel";
import Disclosure from "@/components/Disclosure";
import DisplayPanel from "@/components/DisplayPanel";
import HouseholdBar from "@/components/HouseholdBar";
import HouseholdNamePanel from "@/components/HouseholdNamePanel";
import HouseholdSettings from "@/components/HouseholdSettings";
import InvitePanel from "@/components/InvitePanel";
import ItemsFeed from "@/components/ItemsFeed";
import LiveAnnouncer, { type Announcement } from "@/components/LiveAnnouncer";
import PasswordPanel from "@/components/PasswordPanel";
import ProfilePanel from "@/components/ProfilePanel";
import StudyPanel from "@/components/StudyPanel";
import WeeklyReview from "@/components/WeeklyReview";
import WaitingForPartner from "@/components/WaitingForPartner";
import UnpickedPanel from "@/components/UnpickedPanel";
import { markedDoneByOtherThisWeek } from "@/lib/memory";
import { useHouseholdItems, useResponsibilityCarries } from "@/lib/items";
import { recaptureSuggestions as recaptureSuggestionsFor } from "@/lib/recapture.mjs";
import ResponsibilityDrift from "./ResponsibilityDrift";
import { withResponsibilityCarries } from "@/lib/responsibilities.mjs";
import LongitudinalNoticeBalance from "./LongitudinalNoticeBalance";
import { readStudyConsent } from "@/lib/studyConsent.mjs";
import { useHouseholdMembers } from "@/lib/members";
import { ClockProvider, useClock } from "@/lib/ClockProvider";
import { weekKeyOf } from "@/lib/rhythm.mjs";
import type { Membership } from "@/lib/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  forgetParticipantMembership,
  getOrCreateHouseholdAssignment,
  getParticipantMembership,
} from "@/lib/studyEnrolment.mjs";

type Props = {
  membership: Membership;
  onSignOut: () => void | Promise<void>;
  signingOut?: boolean;
  signOutError?: string | null;
  onHouseholdExit: () => void;
  onMembershipChanged: () => void | Promise<void>;
};

type ConsentStatus = "granted" | "declined" | "undecided";

export default function Board(props: Props) {
  return (
    <ClockProvider>
      <BoardContent {...props} />
    </ClockProvider>
  );
}

function BoardContent({
  membership,
  onSignOut,
  signingOut = false,
  signOutError = null,
  onHouseholdExit,
  onMembershipChanged,
}: Props) {
  const {
    items,
    loading,
    error,
    captureError,
    rejectedText,
    actionError,
    mutatingItemIds,
    offline,
    durabilityLimited,
    unsavedCount,
    addItem,
    resolveItem,
    reopenItem,
    setResolutionScope,
    setCarriedBy,
    setRetracted,
  } = useHouseholdItems(membership);

  // Standing responsibilities somebody has said is on them. Kept in their own
  // hook and their own state so a failed carry can never blank the board, which
  // is the failure mode that matters most on this screen.
  const {
    carries: responsibilityCarries,
    actionError: responsibilityActionError,
    busyLabels: carryBusyLabels,
    setCarried: setResponsibilityCarried,
  } = useResponsibilityCarries(membership);

  // The review's "put this down" action is the same self-declared writer the
  // board uses, with the same guarantee: it names no other person, because the
  // server refuses to clear a carry that is not yours. Wrapped rather than
  // passed straight through so the intent at the call site is the visible one —
  // this is releasing something *you* said you had, not reassigning it.
  const handleReleaseResponsibility = useCallback(
    (label: string) => setResponsibilityCarried(label, false),
    [setResponsibilityCarried],
  );

  /**
   * What the board last answered, in words.
   *
   * The board answers two questions a screen-reader user cannot see answered:
   * "did my capture go in?" and "did marking that as done take?". Both used
   * to be answered only by drawing — a row appeared, a row changed — which is
   * to say, by nothing at all for anybody who cannot see the screen.
   */
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => ({ text, seq: (previous?.seq ?? 0) + 1 }));
  }, []);

  /**
   * The capture box, and a way to put the caret in it.
   *
   * The weekly review stands down on a clear board, and the way back in is
   * this box — so the stand-down offers a control rather than only a
   * sentence. The box is brought into view as well as focused, because on a
   * phone the capture box is a long way from the bottom of the page and a
   * caret in a box you cannot see is no help at all.
   */
  const captureBoxRef = useRef<HTMLTextAreaElement>(null);
  const focusCaptureBox = useCallback(() => {
    const box = captureBoxRef.current;
    if (!box) return;
    box.scrollIntoView({ block: "center" });
    box.focus();
  }, []);

  /** The answer to a capture: what was captured, or how many things. */
  const handleCaptured = useCallback(
    (entries: string[]) => {
      if (entries.length === 0) return;
      announce(
        entries.length === 1
          ? `Captured: ${entries[0]}`
          : `Captured ${entries.length} things`,
      );
    },
    [announce],
  );

  /**
   * The answer to a resolution.
   *
   * The text is read before the write, because the row's own text is what
   * names the thing being talked about, and the announcement is only made
   * once the server has actually taken the mark.
   */
  const handleResolve = useCallback(
    async (id: string) => {
      const text = items.find((item) => item.id === id)?.text;
      if (!(await resolveItem(id))) return;
      announce(`Marked done: ${text ?? "the capture"}`);
    },
    [announce, items, resolveItem],
  );

  const handleReopen = useCallback(
    async (id: string) => {
      const text = items.find((item) => item.id === id)?.text;
      if (!(await reopenItem(id))) return;
      announce(`Marked as not done: ${text ?? "the capture"}`);
    },
    [announce, items, reopenItem],
  );

  /**
   * The other person's changes, which arrive on a poll and are otherwise silent.
   *
   * A board is shared, and the whole point of it is the other person. But a
   * partner's capture used to reach the screen by drawing a row and nothing
   * else, so a screen-reader user learned that their partner had noticed
   * something only by going looking for it. The live region answers their own
   * actions; this answers the household's.
   *
   * What counts as news:
   *
   *  - A capture by somebody else. `created_by` is a user id, not a name, so
   *    two partners who happen to share a name are still told apart.
   *  - A capture of yours that has come back confirmed. The optimistic row
   *    already announced it, and the server row is the same thing, so it is
   *    not news twice.
   *  - The first load is not news. Opening the board to a board that already
   *    has things on it should not read out a backlog.
   */
  const seenBoard = useRef<{ ids: Set<string>; resolved: Set<string> } | null>(null);

  useEffect(() => {
    if (loading) return;
    const confirmed = items.filter((item) => !item.pending);
    const ids = new Set(confirmed.map((item) => item.id));
    const resolved = new Set(confirmed.filter((item) => item.resolved).map((item) => item.id));

    const previous = seenBoard.current;
    seenBoard.current = { ids, resolved };
    // The first board this screen sees is the board as it is, not news.
    if (previous === null) return;

    const fresh = confirmed.filter(
      (item) =>
        !previous.ids.has(item.id) &&
        !item.retracted_at &&
        item.created_by !== membership.user_id,
    );
    const newlyResolved = confirmed.filter(
      (item) =>
        item.resolved &&
        !previous.resolved.has(item.id) &&
        item.resolved_by_user_id !== membership.user_id,
    );

    if (fresh.length > 0) {
      const who = fresh[0].noticed_by;
      announce(
        fresh.length === 1
          ? `${who} noticed: ${fresh[0].text}`
          : `${who} noticed ${fresh.length} new things`,
      );
    } else if (newlyResolved.length > 0) {
      const who = newlyResolved[0].resolved_by ?? "Your partner";
      announce(
        newlyResolved.length === 1
          ? `${who} marked as done: ${newlyResolved[0].text}`
          : `${who} marked ${newlyResolved.length} things as done`,
      );
    }
  }, [announce, items, loading, membership.user_id]);

  // Opt-in study mode: assignment is fetched from the household-
  // authoritative local backend (consent flag required), so every partner/device
  // in the household shares one immutable arm; each partner keeps a personal
  // participantStudyId on their device.
  const [studyArmState, setStudyArm] = useState<"insight" | "control" | null>(null);
  const [studyIdentity, setStudyIdentity] = useState<{
    householdStudyId: string;
    participantStudyId: string;
  } | null>(null);
  const [consentStatus, setConsentStatus] = useState<ConsentStatus | undefined>(undefined);
  const [reviewPulsePending, setReviewPulsePending] = useState(true);
  const [memoryRevealed, setMemoryRevealed] = useState(false);
  // The one population every derived surface may reason about: server-confirmed
  // rows, minus anything the person who captured it withdrew. Retracted rows
  // are still on the server — the record of what was noticed is not rewritten —
  // but they must not count towards load, rhythm, the review, or the memory
  // ritual. Filtering here rather than in each consumer is what keeps a
  // withdrawn capture from quietly colouring one panel but not another.
  const confirmedItems = useMemo(
    () => items.filter((item) => !item.pending && !item.retracted_at),
    [items],
  );
  // The memory check is about THIS week, so it reads the screen's clock like
  // every panel below. It used to call `markedDoneByOtherThisWeek` with no
  // clock and memoise on the item list alone, so the hidden set was frozen at
  // the real time of the last item change: a board left open across Sunday
  // midnight kept last week's partner-done rows hidden behind a memory check
  // that had already moved on to the new week. Keyed on the week string, not
  // the ticking Date, because the week is the only part of the clock it reads.
  const now = useClock();
  const currentWeek = weekKeyOf(now);

  // Items the partner MARKED DONE this week. The pre-reveal memory ritual
  // hides these so the recall test is not given away by the board itself.
  // Named for the stored fact: who marked it, not who did the work.
  const markedDoneByPartner = useMemo(
    () =>
      markedDoneByOtherThisWeek(
        confirmedItems,
        membership.user_id,
        membership.display_name,
        new Date(`${currentWeek}T00:00:00`),
      ),
    [confirmedItems, currentWeek, membership.display_name, membership.user_id],
  );
  const studyActive = consentStatus === "granted";
  const memoryExperienceEnabled =
    !studyActive || studyArmState === "insight";
  const showInsightSurfaces =
    !studyActive || (studyArmState === "insight" && !reviewPulsePending);

  // The partner's display name, derived from the record the board already
  // holds rather than from another fetch. `noticed_by` is the name as that
  // user wrote it, so the newest such row is the freshest label — the same
  // reason the rhythm engine prefers the most recent phrasing. Falls back to
  // null when the partner has not appeared in the record yet.
  const partner = useMemo(() => {
    // A holder object rather than a narrowed local: assignments made inside the
    // helper closure are not tracked by control-flow analysis, so a plain
    // `let` would be inferred as `never` at the read below.
    const best: { name: string | null; at: string; userId: string | null } = {
      name: null,
      at: "",
      userId: null,
    };
    const consider = (userId: string | null, name: string | null, at: string) => {
      if (!userId || !name || userId === membership.user_id) return;
      if (best.name === null || at.localeCompare(best.at ?? "") > 0) {
        best.name = name;
        best.at = at;
        best.userId = userId;
      }
    };
    for (const item of confirmedItems) {
      consider(item.created_by, item.noticed_by, item.created_at ?? "");
      consider(
        item.resolved_by_user_id,
        item.resolved_by,
        item.resolved_at ?? item.created_at ?? "",
      );
    }
    return best;
  }, [confirmedItems, membership.user_id]);

  const partnerName = partner.name;
  // The same derivation yields the partner's id. Kept for the drift panel's
  // own display, but it is no longer what decides whether this household has
  // TWO people — see `roster` below, and the note on `membersFromItems` in
  // WeeklyReview. Reading the count off the item record was the bug: a partner
  // who has joined and not yet captured anything appears in no row, so the
  // household looked like a household of one and the drift observation — the
  // product's headline insight — could never fire for exactly the households
  // it was written for.
  const partnerId = partner.userId;

  // Who actually belongs to this household, from the membership table. The
  // item record cannot answer that: its silence is the evidence, not absence.
  const roster = useHouseholdMembers(membership);

  const hiddenItemIds = useMemo(
    () =>
      memoryExperienceEnabled && !memoryRevealed
        ? markedDoneByPartner.map((item) => item.id)
        : [],
    [markedDoneByPartner, memoryExperienceEnabled, memoryRevealed],
  );
  const visibleItems = useMemo(
    () =>
      hiddenItemIds.length === 0
        ? items
        : items.filter((item) => !hiddenItemIds.includes(item.id)),
    [hiddenItemIds, items],
  );
  // The feed's own list, annotated with whatever standing responsibility covers
  // each row. Without this the feed showed "nobody has said they have it" on an
  // open supply run while the panel directly above said Alex had got supplies —
  // two contradictory things about one arrangement on one screen.
  //
  // `withResponsibilityCarries` only ADDS `responsibility_carried_by`. It never
  // writes into `carried_by_user_id`, because those answer different questions
  // and "who has this row" is not "who has groceries".
  //
  // Derived FROM `visibleItems` rather than from `confirmedItems` so the set of
  // rows shown is unchanged: this list still includes pending and retracted
  // rows, which the feed renders as queued or withdrawn on purpose.
  const visibleItemsWithCarries = useMemo(
    () => withResponsibilityCarries(visibleItems, responsibilityCarries),
    [responsibilityCarries, visibleItems],
  );
  // Everything the weekly review may reason about: confirmed rows only, minus
  // anything still behind the memory check, so nothing is inferred from a
  // capture the household has not seen yet.
  const reviewItems = useMemo(
    () =>
      confirmedItems.filter((item) => !hiddenItemIds.includes(item.id)),
    [confirmedItems, hiddenItemIds],
  );
  const handleMemoryChange = useCallback((revealed: boolean) => {
    setMemoryRevealed(revealed);
  }, []);

  useEffect(() => {
    let consent: ConsentStatus = "undecided";
    try {
      consent = readStudyConsent(window.localStorage);
    } catch {
      consent = "undecided";
    }
    // Browser-only consent read; ordinary use stays outside the study.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConsentStatus(consent);
  }, []);

  useEffect(() => {
    if (consentStatus !== "granted") return;

    let cancelled = false;
    void (async () => {
      try {
        const assignment = await getOrCreateHouseholdAssignment(membership.household_id);
        const participant = getParticipantMembership(window.localStorage, assignment);
        if (!cancelled) {
          setStudyArm(assignment.arm);
          setStudyIdentity({
            householdStudyId: assignment.householdStudyId,
            participantStudyId: participant.participantStudyId,
          });
        }
      } catch {
        // Keep study-only insight content closed if assignment is unavailable.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [consentStatus, membership.household_id]);

  const handleStudyDecision = useCallback((decision: "granted" | "declined") => {
    setConsentStatus(decision);
  }, []);

  // Hoisted into a binding (rather than an optional-chain path inside the
  // deps) so the React Compiler can verify this memoisation.
  const participantHouseholdStudyId = studyIdentity?.householdStudyId ?? null;

  const handleStudyWithdrawn = useCallback(() => {
    try {
      forgetParticipantMembership(window.localStorage, participantHouseholdStudyId);
    } catch {
      // Storage unavailable — nothing durable to forget.
    }
    setStudyArm(null);
    setStudyIdentity(null);
    setConsentStatus("undecided");
    setReviewPulsePending(false);
  }, [participantHouseholdStudyId]);

  // Sync state is announced once, above everything, because it changes what
  // the whole board means: the items on screen may not be the whole story.
  const syncNotices = (
    <>
      {offline && (
        <p
          role="status"
          className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          Noticed cannot sync right now. Captures stay on this device and
          retry automatically when syncing is available again.
        </p>
      )}
      {unsavedCount > 0 && (
        <p
          role="status"
          className="rounded-md bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-950 dark:text-zinc-300"
        >
          {unsavedCount}{" "}
          {unsavedCount === 1 ? "capture is" : "captures are"} waiting to sync.
        </p>
      )}
      {unsavedCount > 0 && durabilityLimited && (
        <p
          role="alert"
          className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          Your browser could not store the full waiting queue. Keep this tab
          open until it syncs; reloading could lose unsynced captures.
        </p>
      )}
      {captureError && (
        <div
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          {/* Direct failures show their text in CaptureBar; failures from a
              queued retry have no such component, so the text is surfaced here
              rather than silently dropped under a banner that promised it. */}
          <p>
            That capture was not saved. The text is shown below so you can try
            again.
          </p>
          {rejectedText && (
            <p className="mt-1 select-all whitespace-pre-wrap font-medium">
              {rejectedText}
            </p>
          )}
        </div>
      )}
      {actionError && (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          That change was not confirmed. We are refreshing the household so
          the item stays accurate; you can try again.
        </p>
      )}
      {responsibilityActionError && (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          That responsibility change was not saved. You can try again.
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          Noticed could not refresh this household. Check your connection, or
          sign in again if your household access changed.
        </p>
      )}
    </>
  );

  // Responsibilities the household has captured before and that are plausibly
  // due again. Derived on-device from the shared rhythm engine — no request,
  // and nothing is created until someone actually taps one. Reads the screen's
  // clock like every other panel, so a chip retires when its rhythm goes stale
  // instead of staying frozen at the real time of the last item change.
  const recaptureSuggestions = useMemo(
    () => recaptureSuggestionsFor(confirmedItems, { now }),
    [confirmedItems, now],
  );

  // Finding one capture in a long board is a reading problem, not a household
  // fact, so search and filters stay local: no request, no stored state.
  const [boardQuery, setBoardQuery] = useState("");
  const [boardFilter, setBoardFilter] = useState<BoardFilter>("all");
  const boardFilterActive = isBoardFilterActive(boardQuery, boardFilter);
  const clearBoardFilter = useCallback(() => {
    setBoardQuery("");
    setBoardFilter("all");
  }, []);
  const filteredBoardItems = useMemo(
    () => filterBoardItems(visibleItemsWithCarries, boardQuery, boardFilter, membership.user_id),
    [visibleItemsWithCarries, boardQuery, boardFilter, membership.user_id],
  );

  return (
    <>
      <div className="flex w-full max-w-2xl flex-col gap-6">
      {/* The board's answers, spoken. One region for the whole screen, so a
          screen-reader user hears what the board did rather than watching it
          happen. */}
      <LiveAnnouncer announcement={announcement} />
      <HouseholdBar
        membership={membership}
        onSignOut={onSignOut}
        signingOut={signingOut}
      />
      {signOutError && (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          {signOutError}
        </p>
      )}
      <div className="flex flex-col gap-3">{syncNotices}</div>

      {!loading && <BoardHeadline items={confirmedItems} />}

      {/*
        Three levels, in the order the product actually works:

          1. Capture           the only thing you do to start
          2. What was noticed   the shared record
          3. Reflection         the weekly review and the patterns

        Administration, invitations and research consent used to sit between
        the capture box and the board, at the same visual weight as everything
        else, so the primary action was four panels down the page. They are
        folded into one disclosure at the bottom instead: nothing is removed,
        and the order now matches what the product is for.
      */}
      {/* The one action that unlocks the rest of the product, placed above the
          capture box rather than in the settings disclosure at the bottom.
          Almost every comparative insight — drift, redistribution, the noticing
          balance — needs a second person, so a household of one was getting a
          fraction of Noticed with nothing anywhere saying why. Shown until a
          second member exists, or until the person says "not now"; never again
          after that, and never as a count or a verdict. */}
      {!roster.loading && !roster.hasTwoPeople && (
        <WaitingForPartner
          householdId={membership.household_id}
          waiting={!roster.hasTwoPeople}
        />
      )}

      <section aria-labelledby="board-capture" className="flex flex-col gap-3">
        <h2
          id="board-capture"
          className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
        >
          Capture
        </h2>
        <CaptureBar
          ref={captureBoxRef}
          onCapture={addItem}
          onCaptured={handleCaptured}
          suggestions={recaptureSuggestions}
        />
      </section>

      <section aria-labelledby="board-noticed" className="flex flex-col gap-4">
        <h2 id="board-noticed" className="sr-only">
          What the household has noticed
        </h2>
        {loading ? (
          <p className="text-sm text-zinc-500" role="status">
            Loading board…
          </p>
        ) : (
          <>
            <ItemsFeed
              items={filteredBoardItems}
              filterBar={
                <BoardFilterBar
                  query={boardQuery}
                  onQueryChange={setBoardQuery}
                  filter={boardFilter}
                  onFilterChange={setBoardFilter}
                  resultCount={filteredBoardItems.length}
                  onClear={clearBoardFilter}
                />
              }
              filterActive={boardFilterActive}
              onClearFilter={clearBoardFilter}
              // A filter or a search that can match a RESOLVED row has to win
              // over the collapse, because those are exactly the rows the feed
              // hides. "Noticed by me" and "Someone on it" match finished rows
              // too, and a search for any finished text does — so without this
              // the feed reports matches it then refuses to show.
              expandDone={boardFilterActive}
            hiddenCount={hiddenItemIds.length}
            onResolve={handleResolve}
            onReopen={handleReopen}
            onAttribute={setResolutionScope}
            onCarry={setCarriedBy}
            onRetract={setRetracted}
            currentName={membership.display_name}
            currentUserId={membership.user_id}
            partnerName={partnerName ?? undefined}
            mutatingItemIds={mutatingItemIds}
            />
          </>
        )}
      </section>

      {/* Standing responsibilities with nobody on them. Placed with the other
          observation panels rather than inside the review: this is a property of
          the whole record so far, not of any one week, and the review has its
          own weekly framing to stay internally consistent with. */}
      {!loading ? (
        <ResponsibilityDrift
          items={confirmedItems}
          membership={membership}
          carries={responsibilityCarries}
          partnerId={partnerId}
          members={roster.members}
          onCarry={setResponsibilityCarried}
          onAnnounce={announce}
          busyLabels={carryBusyLabels}
        />
      ) : null}

      {/* Open captures nobody has claimed — the gap between noticing and doing
          made visible. Sits directly after the standing-responsibility panel
          because both are observations about the whole record rather than one
          week, and before the longitudinal panel, which is the longer view of
          the same data. Carries are passed for the same reason the drift panel
          gets them: a row covered by a standing agreement is held, not
          unpicked, and this panel must not contradict the feed about it. */}
      {!loading ? (
        <UnpickedPanel
          items={confirmedItems}
          membership={membership}
          carries={responsibilityCarries}
          partnerId={partnerId}
          members={roster.members}
          onCarry={setCarriedBy}
          onAnnounce={announce}
          mutatingItemIds={mutatingItemIds}
        />
      ) : null}

      {/* Counted, then compared, then offered — each tier labelled, so a couple
          arguing about what the app is claiming can point at which kind of claim
          it is. Goes below the drift panel because it is the longer view of the
          same record and should not compete with the immediate observation. */}
      {!loading ? <LongitudinalNoticeBalance items={confirmedItems} /> : null}

      <section aria-labelledby="board-reflection" className="flex flex-col gap-4">
        {/* The review card carries the visible "Weekly review" heading; this
            label exists for structure and screen-reader navigation only, so
            the same title is not printed twice. */}
        <h2 id="board-reflection" className="sr-only">
          Reflection
        </h2>
        <WeeklyReview
          items={confirmedItems}
          visibleItems={reviewItems}
          currentName={membership.display_name}
          currentUserId={membership.user_id}
          householdId={membership.household_id}
          userId={membership.user_id}
          studyArm={studyArmState}
          studyActive={studyActive}
          insightsAllowed={showInsightSurfaces}
          onPulsePendingChange={setReviewPulsePending}
          onReviewChange={handleMemoryChange}
          onAnnounce={announce}
          onFocusCapture={focusCaptureBox}
          carries={responsibilityCarries}
          onReleaseCarry={handleReleaseResponsibility}
          carryBusyLabels={carryBusyLabels}
          roster={roster.members}
        />
      </section>

      <Disclosure
        title="Household and settings"
        hint="Invite your partner, take a copy of your record, change names, or manage your account"
      >
        <HouseholdNamePanel membership={membership} onRenamed={onMembershipChanged} />
        <ProfilePanel membership={membership} onMembershipChanged={onMembershipChanged} />
        {membership.role === "owner" && (
          <InvitePanel
            householdId={membership.household_id}
            householdName={membership.household_name}
          />
        )}
        {/* Taking the record away, for BOTH members. Deliberately outside the
            owner-only block: leaving is something either person can do, and so
            is taking your own data with you. */}
        <section
          aria-labelledby="household-export-title"
          data-testid="household-export"
          className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800"
        >
          <h3 id="household-export-title" className="text-sm font-semibold">
            Take a copy of this household
          </h3>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Every capture you have written down, in a file you keep. No
            passwords, no email addresses, and nothing belonging to anyone
            else.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={`/api/households/${membership.household_id}/export?format=json`}
              download
              data-testid="export-json"
              className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Download as JSON
            </a>
            <a
              href={`/api/households/${membership.household_id}/export?format=csv`}
              download
              data-testid="export-csv"
              className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Download as a spreadsheet
            </a>
          </div>
        </section>
        <HouseholdSettings
          membership={membership}
          onHouseholdExit={onHouseholdExit}
          onMembershipChanged={onMembershipChanged}
        />
        <PasswordPanel />
        <DisplayPanel />
        <DeleteAccountPanel onAccountDeleted={onHouseholdExit} />
        <StudyPanel
          status={consentStatus}
          enrolled={studyIdentity != null}
          onDecided={handleStudyDecision}
          onWithdrawn={handleStudyWithdrawn}
        />
      </Disclosure>
      </div>
    </>
  );
}
