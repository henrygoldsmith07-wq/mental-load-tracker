"use client";

import CaptureBar from "@/components/CaptureBar";
import Disclosure from "@/components/Disclosure";
import HouseholdBar from "@/components/HouseholdBar";
import HouseholdSettings from "@/components/HouseholdSettings";
import InvitePanel from "@/components/InvitePanel";
import InvisibleWorkMemory from "@/components/InvisibleWorkMemory";
import ItemsFeed from "@/components/ItemsFeed";
import LoadKinds from "@/components/LoadKinds";
import QuietForecast from "@/components/QuietForecast";
import StudyPanel from "@/components/StudyPanel";
import WeeklyDigest from "@/components/WeeklyDigest";
import { markedDoneByOtherThisWeek } from "@/lib/memory";
import { useHouseholdItems } from "@/lib/items";
import { readStudyConsent } from "@/lib/studyConsent.mjs";
import type { Membership } from "@/lib/types";
import { useCallback, useEffect, useMemo, useState } from "react";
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

export default function Board({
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
    actionError,
    mutatingItemIds,
    offline,
    durabilityLimited,
    unsavedCount,
    addItem,
    resolveItem,
    reopenItem,
    setResolutionScope,
  } = useHouseholdItems(membership);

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
  const confirmedItems = useMemo(
    () => items.filter((item) => !item.pending),
    [items],
  );
  // Items the partner MARKED DONE this week. The pre-reveal memory ritual
  // hides these so the recall test is not given away by the board itself.
  // Named for the stored fact: who marked it, not who did the work.
  const markedDoneByPartner = useMemo(
    () =>
      markedDoneByOtherThisWeek(
        confirmedItems,
        membership.user_id,
        membership.display_name,
      ),
    [confirmedItems, membership.display_name, membership.user_id],
  );
  const studyActive = consentStatus === "granted";
  const memoryExperienceEnabled =
    !studyActive || studyArmState === "insight";
  const showInsightSurfaces =
    !studyActive || (studyArmState === "insight" && !reviewPulsePending);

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
  const forecastItems = useMemo(
    () =>
      hiddenItemIds.length === 0
        ? confirmedItems
        : confirmedItems.filter((item) => !hiddenItemIds.includes(item.id)),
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
          className="rounded-md bg-zinc-100 px-3 py-2 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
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
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          That capture was not saved. Its text is back in the box so you can
          edit it or try again.
        </p>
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

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6">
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
      <section aria-labelledby="board-capture" className="flex flex-col gap-3">
        <h2
          id="board-capture"
          className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
        >
          Capture
        </h2>
        <CaptureBar onCapture={addItem} />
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
          <ItemsFeed
            items={visibleItems}
            hiddenCount={hiddenItemIds.length}
            onResolve={resolveItem}
            onReopen={reopenItem}
            onAttribute={setResolutionScope}
            currentName={membership.display_name}
            mutatingItemIds={mutatingItemIds}
          />
        )}
      </section>

      <section aria-labelledby="board-reflection" className="flex flex-col gap-4">
        <h2
          id="board-reflection"
          className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
        >
          Reflection and patterns
        </h2>
        <WeeklyDigest
          items={confirmedItems}
          currentName={membership.display_name}
          currentUserId={membership.user_id}
          householdId={membership.household_id}
          userId={membership.user_id}
          studyArm={studyArmState}
          studyActive={studyActive}
          onPulsePendingChange={setReviewPulsePending}
        />
        {showInsightSurfaces && (
          <>
            <InvisibleWorkMemory
              householdId={membership.household_id}
              userId={membership.user_id}
              currentName={membership.display_name}
              items={confirmedItems}
              onReviewChange={handleMemoryChange}
            />
            <QuietForecast items={forecastItems} />
            <LoadKinds items={confirmedItems} />
          </>
        )}
      </section>

      <Disclosure
        title="Household and settings"
        hint="Invite your partner, change your name, or leave this household"
      >
        {membership.role === "owner" && (
          <InvitePanel
            householdId={membership.household_id}
            householdName={membership.household_name}
          />
        )}
        <HouseholdSettings
          membership={membership}
          onHouseholdExit={onHouseholdExit}
          onMembershipChanged={onMembershipChanged}
        />
        <StudyPanel
          status={consentStatus}
          enrolled={studyIdentity != null}
          onDecided={handleStudyDecision}
          onWithdrawn={handleStudyWithdrawn}
        />
      </Disclosure>
    </div>
  );
}
