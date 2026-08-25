"use client";

import CaptureBar from "@/components/CaptureBar";
import HouseholdBar from "@/components/HouseholdBar";
import InvitePanel from "@/components/InvitePanel";
import ItemsFeed from "@/components/ItemsFeed";
import WeeklyDigest from "@/components/WeeklyDigest";
import { useHouseholdItems } from "@/lib/items";
import type { Membership } from "@/lib/types";
import { useMemo, useState } from "react";
import { getOrCreateAssignment } from "@/lib/studyEnrolment.mjs";

type Props = {
  membership: Membership;
  onSignOut: () => void;
};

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

  // Opt-in study mode: assignment exists only when the user has consented
  // (flag set by settings), and is household-level + immutable thereafter.
  const studyArm = useMemo(() => {
    try {
      if (
        window.localStorage.getItem("noticed.study-consent.v3") !== "granted"
      ) {
        return null;
      }
      return getOrCreateAssignment(window.localStorage, membership.household_id)
        .arm;
    } catch {
      return null;
    }
  }, [membership.household_id]);
  const [studyArmState] = useState(studyArm);

  return (
    <div className="flex w-full max-w-2xl flex-col gap-6">
      <HouseholdBar membership={membership} onSignOut={onSignOut} />
      {membership.role === "owner" && <InvitePanel householdId={membership.household_id} />}
      <CaptureBar onCapture={addItem} />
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
