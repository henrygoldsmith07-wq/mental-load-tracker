"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Board from "@/components/Board";
import LoadingSkeleton from "@/components/LoadingSkeleton";
import { useAuth } from "@/lib/auth";
import { useCurrentMembership } from "@/lib/membership";

export default function BoardPage() {
  const router = useRouter();
  const {
    session,
    loading: authLoading,
    error: authError,
    signOut,
    refresh: refreshAuth,
  } = useAuth();
  const [preferredHouseholdId, setPreferredHouseholdId] = useState<string | null>(null);
  const [urlLoaded, setUrlLoaded] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const revalidated401Ref = useRef<number | null>(null);
  const {
    membership,
    loading: membershipLoading,
    error: membershipError,
    errorStatus: membershipErrorStatus,
    refresh: refreshMembership,
  } = useCurrentMembership(preferredHouseholdId, Boolean(session));

  useEffect(() => {
    const householdId = new URLSearchParams(window.location.search).get("household");
    // Browser-only URL state is initialized after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreferredHouseholdId(householdId);
    setUrlLoaded(true);
  }, []);

  useEffect(() => {
    if (urlLoaded && !authLoading && !session && !authError) {
      router.replace("/");
    }
  }, [authError, authLoading, router, session, urlLoaded]);

  useEffect(() => {
    if (
      !authLoading &&
      session &&
      !membershipLoading &&
      !membership
    ) {
      if (membershipErrorStatus === 401 && !authError) {
        // Exactly one revalidation per 401 episode. Without the guard, each
        // revalidated session re-runs this effect and re-triggers auth
        // verification forever — the loop that kept the board on its splash
        // screen while every request answered 200.
        if (revalidated401Ref.current !== membershipErrorStatus) {
          revalidated401Ref.current = membershipErrorStatus;
          void refreshAuth();
        }
        return;
      }
      if (!membershipError || membershipErrorStatus === 403 || membershipErrorStatus === 404) {
        router.replace("/");
      }
    }
    if (membership) {
      // A resolved membership ends the episode; a later 401 gets one new try.
      revalidated401Ref.current = null;
    }
  }, [
    authError,
    authLoading,
    membership,
    membershipError,
    membershipErrorStatus,
    membershipLoading,
    refreshAuth,
    router,
    session,
    urlLoaded,
  ]);

  async function handleSignOut() {
    if (signingOut) return;
    setSignOutError(null);
    setSigningOut(true);
    const result = await signOut();
    if (result.error) {
      setSignOutError("Could not sign out. Check your connection and try again.");
      setSigningOut(false);
      return;
    }
    router.replace("/");
  }

  if (!urlLoaded || authLoading || (session && membershipLoading)) {
    return (
      <div className="flex flex-1 items-center justify-center bg-zinc-50 px-6 py-16 dark:bg-black">
        <div role="status" className="flex w-full max-w-md flex-col gap-3">
          <span className="sr-only">Opening your household…</span>
          <LoadingSkeleton rows={2} />
        </div>
      </div>
    );
  }

  if (!session && authError) {
    return (
      <div className="flex flex-1 items-center justify-center bg-zinc-50 px-6 py-16 dark:bg-black">
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            Noticed could not verify your session right now.
          </p>
          <button
            type="button"
            onClick={() => void refreshAuth()}
            className="min-h-11 rounded-md border border-zinc-300 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!session) return null;

  if (!membership && membershipError) {
    return (
      <div className="flex flex-1 items-center justify-center bg-zinc-50 px-6 py-16 dark:bg-black">
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            Noticed could not verify your household right now.
          </p>
          <button
            type="button"
            onClick={() => void refreshMembership()}
            className="min-h-11 rounded-md border border-zinc-300 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!membership) return null;

  return (
    <div className="flex flex-1 flex-col items-center bg-zinc-50 px-6 py-10 dark:bg-black">
      <main className="flex w-full flex-col items-center gap-3">
        {/* The board's visible headings are h2 sections; a screen reader still
            needs a top-level heading to orient on. */}
        <h1 className="sr-only">Your household board</h1>
        {membershipError && (
          <p
            role="status"
            className="w-full max-w-2xl rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200"
          >
            Household updates could not be checked. Showing the last verified membership.
          </p>
        )}
        <Board
          membership={membership}
          onSignOut={handleSignOut}
          signingOut={signingOut}
          signOutError={signOutError}
          onHouseholdExit={() => router.replace("/")}
          onMembershipChanged={refreshMembership}
        />
      </main>
    </div>
  );
}
