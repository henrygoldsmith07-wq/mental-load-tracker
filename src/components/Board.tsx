"use client";

import CaptureBar from "@/components/CaptureBar";
import HouseholdBar from "@/components/HouseholdBar";
import InvitePanel from "@/components/InvitePanel";
import ItemsFeed from "@/components/ItemsFeed";
import StudyPanel from "@/components/StudyPanel";
import WeeklyDigest from "@/components/WeeklyDigest";
import { useHouseholdItems } from "@/lib/items";
import { readStudyConsent } from "@/lib/studyConsent.mjs";
import type { Membership } from "@/lib/types";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  forgetParticipantMembership,
  getOrCreateHouseholdAssignment,
  getParticipantMembership,
} from "@/lib/studyEnrolment.mjs";

type Props = {
  membership: Membership;
  onSignOut: () => void;
};

type ConsentStatus = "granted" | "declined" | "undecided";

export default function Board({ membership, onSignOut }: Props) {
  const {
    items,
    loading,
    error,
    offline,
    unsavedCount,
    addItem,
    resolveItem,
    reopenItem,
  } = useHouseholdItems(membership);

  // Opt-in study mode: assignment is fetched from the household-
  // authoritative backend only after this device explicitly granted
  // consent, so every partner/device in the household shares one immutable
  // arm; each partner keeps a personal participantStudyId on their device.
  const [studyArmState, setStudyArm] = useState<"insight" | "control" | null>(null);
  const [studyIdentity, setStudyIdentity] = useState<Record<string, string> | null>(null);
  const [consentStatus, setConsentStatus] = useState<ConsentStatus | undefined>(
    undefined,
  );

  useEffect(() => {
    // Browser-only storage read; must happen after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConsentStatus(readStudyConsent(window.localStorage));
  }, []);

  useEffect(() => {
    if (consentStatus !== "granted") return;
    let cancelled = false;
    void (async () => {
      try {
        const { supabase } = await import("@/lib/supabase");
        if (!supabase) return;
        const assignment = await getOrCreateHouseholdAssignment(
          supabase,
          membership.household_id,
        );
        const participant = getParticipantMembership(
          window.localStorage,
          assignment,
        );
        if (!cancelled) {
          setStudyArm(assignment.arm);
          setStudyIdentity({
            ...assignment,
            ...participant,
          } as unknown as Record<string, string>);
        }
      } catch {
        // Backend unavailable — the review runs without study mode.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [consentStatus, membership.household_id]);

  const handleStudyDecision = useCallback((decision: "granted" | "declined") => {
    setConsentStatus(decision);
  }, []);

  const handleWithdrawn = useCallback(() => {
    try {
      forgetParticipantMembership(window.localStorage);
    } catch {
      // Storage unavailable — nothing durable to forget.
    }
    setStudyArm(null);
    setStudyIdentity(null);
    setConsentStatus("undecided");
  }, []);

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6">
      <HouseholdBar membership={membership} onSignOut={onSignOut} />
      {membership.role === "owner" && <InvitePanel householdId={membership.household_id} />}
      <CaptureBar onCapture={addItem} />
      <StudyPanel
        status={consentStatus}
        enrolled={studyIdentity != null}
        onDecided={handleStudyDecision}
        onWithdrawn={handleWithdrawn}
      />
      {offline && (
        <p
          role="status"
          className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200"
        >
          You appear to be offline. Captures are kept on this device and sent
          when the connection returns.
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
      {error && (
        <p
          role="alert"
          className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300"
        >
          We could not sync this household. Your access may have been removed; sign out and sign in again.
        </p>
      )}
        <WeeklyDigest
          items={items.filter((item) => !item.pending)}
          currentName={membership.display_name}
          studyArm={studyArmState}
        />
      {loading ? (
        <p className="text-sm text-zinc-500" role="status">
          Loading board…
        </p>
      ) : (
        <ItemsFeed
          items={items}
          onResolve={resolveItem}
          onReopen={reopenItem}
          currentName={membership.display_name}
        />
      )}
    </div>
  );
}
