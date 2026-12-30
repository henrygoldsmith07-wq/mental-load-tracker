"use client";

import { useState } from "react";
import { signInWithPassword, signUpWithPassword } from "@/lib/auth";
import {
  acceptHouseholdInvitation,
  claimLegacyHousehold,
  createHousehold,
} from "@/lib/household";
import { IDENTITY_COLORS } from "@/lib/types";
import { invitationTokenFromInput } from "@/components/OnboardingForm";

/**
 * What the first run is doing, told to the page so it can hold the screen
 * steady while the work happens.
 *
 * The account and the household are two requests. Between them there is a
 * moment where the account exists and the household does not — and the page
 * would otherwise swap to the household setup form in that gap, which is
 * exactly the second screen this flow exists to remove.
 */
export type FirstRunState =
  | { phase: "idle" }
  | { phase: "working" }
  | { phase: "deferred"; intent: HouseholdIntent }
  | { phase: "failed"; intent: HouseholdIntent; message: string }
  | { phase: "ready"; householdId: string };

export type HouseholdIntent = "start" | "invite" | "legacy";

type Props = {
  hasInvitation: boolean;
  /** The invitation token from the URL, if the link carried one. */
  invitationToken?: string | null;
  onFirstRun: (state: FirstRunState) => void;
};

/**
 * The first question, asked before the sign-up form (Bevel playbook, Henry
 * 29 Dec: ask what is wrong before selling, and let every answer name the
 * screen it unlocks).
 */
const START_ANSWERS = [
  {
    id: "carrying",
    label: "Who ends up doing it",
    payoff: "Every capture will show who noticed it and who is carrying it.",
  },
  {
    id: "undone",
    label: "What never gets done",
    payoff: "Unpicked will show what nobody has taken on, before it ages.",
  },
  {
    id: "balance",
    label: "How much I am carrying",
    payoff: "The weekly review counts what each of you noticed and carried.",
  },
] as const;

export default function AuthForm({ hasInvitation, invitationToken, onFirstRun }: Props) {
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [answer, setAnswer] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(IDENTITY_COLORS[0].hex);
  // Starting a household is the common case, so it is the default. A link
  // with an invitation on it means the other case, and the token is already
  // in the URL.
  const [intent, setIntent] = useState<HouseholdIntent>(
    hasInvitation ? "invite" : "start",
  );
  const [invitation, setInvitation] = useState(
    invitationToken ? invitationTokenFromInput(invitationToken) : "",
  );
  const [legacyCode, setLegacyCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /**
   * Set the household up, now that the account exists.
   *
   * All three paths end in the same place: a household the person is in, and
   * a board they can capture on. The only path that does not is "join" with
   * no link yet — and that one deliberately defers, because the invitation
   * may not have arrived and a person who is about to be invited must not be
   * quietly given a household of their own they can never leave.
   */
  async function setUpHousehold(trimmedName: string): Promise<void> {
    if (intent === "invite") {
      if (!invitation.trim()) {
        onFirstRun({ phase: "deferred", intent });
        return;
      }
      const joined = await acceptHouseholdInvitation(
        invitationTokenFromInput(invitation.trim()),
        trimmedName,
        color,
      );
      if (joined.error || !joined.data) {
        onFirstRun({
          phase: "failed",
          intent,
          message: joined.error ?? "That invitation is no longer valid.",
        });
        return;
      }
      onFirstRun({ phase: "ready", householdId: joined.data.householdId });
      return;
    }

    if (intent === "legacy") {
      if (!legacyCode.trim()) {
        onFirstRun({ phase: "deferred", intent });
        return;
      }
      const claimed = await claimLegacyHousehold(
        legacyCode.trim(),
        trimmedName,
        color,
      );
      if (claimed.error || !claimed.data) {
        onFirstRun({
          phase: "failed",
          intent,
          message: claimed.error ?? "That legacy household could not be migrated.",
        });
        return;
      }
      onFirstRun({ phase: "ready", householdId: claimed.data.householdId });
      return;
    }

    const created = await createHousehold(trimmedName, color);
    if (created.error || !created.data) {
      onFirstRun({
        phase: "failed",
        intent,
        message: created.error ?? "Could not create the household.",
      });
      return;
    }
    onFirstRun({ phase: "ready", householdId: created.data.householdId });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    if (mode === "sign-in") {
      const result = await signInWithPassword(email.trim(), password);
      setSubmitting(false);
      if (result.error) {
        setError(result.error.message);
        return;
      }
      return;
    }

    const trimmedName = name.trim();
    const result = await signUpWithPassword(email.trim(), password);
    if (result.error) {
      // The account was not created, so this screen is still the right place
      // to say so.
      setSubmitting(false);
      setError(result.error.message);
      return;
    }

    // The account exists. The page takes over from here, so the household
    // setup is not interrupted by a second screen.
    onFirstRun({ phase: "working" });
    await setUpHousehold(trimmedName);
  }

  const heading = hasInvitation
    ? "Accept your household invitation"
    : mode === "sign-up"
      ? "Start using Noticed"
      : "Sign in to Noticed";

  const submitLabel =
    mode === "sign-in"
      ? "Sign in"
      : intent === "start"
        ? "Start household"
        : intent === "invite"
          ? invitation.trim()
            ? "Join household"
            : "Create account"
          : legacyCode.trim()
            ? "Migrate household"
            : "Create account";

  const canSubmit =
    mode === "sign-in"
      ? Boolean(email.trim()) && password.length >= 10
      : Boolean(email.trim()) && password.length >= 10 && Boolean(name.trim());

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full max-w-md flex-col gap-5 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div>
        <h2 className="text-lg font-semibold">{heading}</h2>
        <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
          Your account is the access boundary for every household you join.
        </p>
      </div>

      <div
        className="flex rounded-lg bg-zinc-100 p-1 text-sm font-medium dark:bg-zinc-950"
        role="group"
        aria-label="Choose sign in or create account"
      >
        <button
          type="button"
          onClick={() => setMode("sign-in")}
          aria-pressed={mode === "sign-in"}
          className={`flex-1 rounded-md py-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${
            mode === "sign-in" ? "bg-white shadow-sm dark:bg-zinc-800" : "text-zinc-600 dark:text-zinc-400"
          }`}
        >
          Sign in
        </button>
        <button
          type="button"
          onClick={() => setMode("sign-up")}
          aria-pressed={mode === "sign-up"}
          className={`flex-1 rounded-md py-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${
            mode === "sign-up" ? "bg-white shadow-sm dark:bg-zinc-800" : "text-zinc-600 dark:text-zinc-400"
          }`}
        >
          Create account
        </button>
      </div>

      {mode === "sign-up" && !answer && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">What is hardest to see right now?</p>
          {START_ANSWERS.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setAnswer(option.id)}
              className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-left text-sm font-medium transition hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:hover:bg-zinc-900"
            >
              {option.label}
            </button>
          ))}
        </div>
      )}

      {mode === "sign-up" && answer && (
        <>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {START_ANSWERS.find((option) => option.id === answer)?.payoff}
          </p>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-medium">Your name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Jordan"
              autoComplete="name"
              maxLength={30}
              required
              className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700"
            />
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              How your partner will see you. You can change it later.
            </span>
          </label>

          <fieldset className="flex flex-col gap-1.5 text-sm">
            <legend className="font-medium">Your color</legend>
            <div className="mt-1.5 flex gap-2">
              {IDENTITY_COLORS.map(({ hex, name: colorName }) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  aria-label={`Choose ${colorName}`}
                  aria-pressed={color === hex}
                  className={`h-11 w-11 rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${
                    color === hex
                      ? "ring-2 ring-offset-2 ring-zinc-900 dark:ring-offset-black dark:ring-zinc-100"
                      : ""
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
            </div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              So your partner can tell at a glance who noticed what. You can
              change it later.
            </span>
          </fieldset>
        </>
      )}

      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Email</span>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
          className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700"
        />
      </label>

      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Password</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          minLength={10}
          required
          className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700"
        />
      </label>

      {mode === "sign-up" && (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="font-medium">Your household</legend>

          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="radio"
              name="household-intent"
              value="start"
              checked={intent === "start"}
              onChange={() => setIntent("start")}
              className="mt-1"
            />
            <span>
              <span className="block font-medium">Start a household</span>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                You are the first person on the board. You can invite your
                partner whenever you like.
              </span>
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="radio"
              name="household-intent"
              value="invite"
              checked={intent === "invite"}
              onChange={() => setIntent("invite")}
              className="mt-1"
            />
            <span>
              <span className="block font-medium">
                Join a household you were invited to
              </span>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                Paste the invitation link. If it has not arrived yet, you can
                add it afterwards.
              </span>
            </span>
          </label>

          {intent === "invite" && (
            <label className="flex flex-col gap-1.5 pl-6 text-sm">
              <span className="font-medium">Invitation link or token</span>
              <input
                value={invitation}
                onChange={(e) => setInvitation(e.target.value)}
                placeholder="Paste the invitation link or token"
                className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-xs focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700"
                maxLength={2048}
              />
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                You can paste the full Noticed invitation link or just its
                token. Invitations expire after 7 days and can be revoked by
                the owner.
              </span>
            </label>
          )}

          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="radio"
              name="household-intent"
              value="legacy"
              checked={intent === "legacy"}
              onChange={() => setIntent("legacy")}
              className="mt-1"
            />
            <span>
              <span className="block font-medium">
                Migrate an existing household code
              </span>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400">
                Only for a v1 household with a one-time code.
              </span>
            </span>
          </label>

          {intent === "legacy" && (
            <label className="flex flex-col gap-1.5 pl-6 text-sm">
              <span className="font-medium">Old household code</span>
              <input
                value={legacyCode}
                onChange={(e) => setLegacyCode(e.target.value.toUpperCase())}
                placeholder="Only for an existing v1 household"
                className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 uppercase tracking-widest focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700"
                maxLength={32}
              />
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                This one-time migration makes your authenticated account the
                new owner.
              </span>
            </label>
          )}
        </fieldset>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={submitting || !canSubmit}
        data-testid="auth-submit"
        className="min-h-11 rounded-md bg-zinc-900 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
      >
        {submitting ? "One sec…" : submitLabel}
      </button>
    </form>
  );
}
