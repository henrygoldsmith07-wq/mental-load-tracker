"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import AuthForm from "@/components/AuthForm";
import OnboardingForm from "@/components/OnboardingForm";
import { useAuth } from "@/lib/auth";
import { useCurrentMembership } from "@/lib/membership";

export default function Home() {
  const router = useRouter();
  const {
    session,
    loading: authLoading,
    error: authError,
    refresh: refreshAuth,
  } = useAuth();
  const {
    membership,
    loading: membershipLoading,
    error: membershipError,
    errorStatus: membershipErrorStatus,
    refresh: refreshMembership,
  } = useCurrentMembership(null, Boolean(session));
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [urlLoaded, setUrlLoaded] = useState(false);
  const revalidated401Ref = useRef<number | null>(null);

  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, "");
    const token =
      new URLSearchParams(hash).get("invite") ??
      new URLSearchParams(window.location.search).get("invite");
    // Browser-only URL state is initialized after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInviteToken(token);
    setUrlLoaded(true);
  }, []);

  useEffect(() => {
    if (!authLoading && session && !membershipLoading && membership) {
      router.replace(`/board?household=${encodeURIComponent(membership.household_id)}`);
    }
  }, [authLoading, membership, membershipLoading, router, session]);

  useEffect(() => {
    if (
      !authLoading &&
      session &&
      !membershipLoading &&
      !membership &&
      membershipErrorStatus === 401 &&
      !authError
    ) {
      // Exactly one revalidation per 401 episode: without the guard, every
      // revalidated session re-triggers this effect and auth verification
      // loops forever.
      if (revalidated401Ref.current !== membershipErrorStatus) {
        revalidated401Ref.current = membershipErrorStatus;
        void refreshAuth();
      }
    }
    if (membership) {
      revalidated401Ref.current = null;
    }
  }, [
    authError,
    authLoading,
    membership,
    membershipErrorStatus,
    membershipLoading,
    refreshAuth,
    session,
  ]);

  if (!urlLoaded || authLoading || (session && membershipLoading) || (session && membership)) {
    return (
      <div className="flex flex-1 items-center justify-center bg-zinc-50 px-6 py-16 dark:bg-black">
        <p role="status" className="text-sm text-zinc-500 dark:text-zinc-400">
          {session ? "Opening your household…" : "Loading Noticed…"}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center bg-zinc-50 px-6 py-16 dark:bg-black">
      <main className="flex w-full max-w-md flex-col items-center gap-8">
        <Brand />
        {!session && authError ? (
          <div className="flex w-full flex-col items-center gap-3 rounded-xl border border-zinc-200 bg-white p-6 text-center dark:border-zinc-800 dark:bg-zinc-950">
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
        ) : !session ? (
          <AuthForm hasInvitation={Boolean(inviteToken)} />
        ) : membershipError && !membership ? (
          <div className="flex w-full flex-col items-center gap-3 rounded-xl border border-zinc-200 bg-white p-6 text-center dark:border-zinc-800 dark:bg-zinc-950">
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              Noticed could not check whether this account already belongs to a household.
            </p>
            <button
              type="button"
              onClick={() => void refreshMembership()}
              className="min-h-11 rounded-md border border-zinc-300 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
            >
              Try again
            </button>
          </div>
        ) : (
          <OnboardingForm
            initialInvitationToken={inviteToken}
            onComplete={(householdId) =>
              router.replace(`/board?household=${encodeURIComponent(householdId)}`)
            }
          />
        )}
      </main>
    </div>
  );
}

function Brand() {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <Image src="/logo.svg" alt="" width={48} height={48} className="rounded-xl" aria-hidden="true" />
      <h1 className="text-3xl font-semibold tracking-tight">Noticed</h1>
      <p className="max-w-sm text-zinc-600 dark:text-zinc-400">
        A shared board for two people running a household. Notice what needs
        doing — “School form needs signing”, “We&apos;re nearly out of
        washing tablets” — and both of you see the same record. Not a chore
        rota and not a to-do list: the weekly review turns what you noticed
        into a conversation about what you&apos;re both carrying.
      </p>
    </div>
  );
}
