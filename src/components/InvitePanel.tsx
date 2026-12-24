"use client";

import { useEffect, useId, useState } from "react";
import { useClock } from "@/lib/ClockProvider";
import {
  createHouseholdInvitation,
  listHouseholdInvitations,
  revokeHouseholdInvitation,
} from "@/lib/household";
import type { HouseholdInvitation } from "@/lib/types";

type Props = {
  householdId: string;
  householdName?: string;
};

/**
 * One link, one household: the email draft explains what the link grants
 * and when it stops working, so expiry is never a surprise.
 */
export function buildInviteEmail(
  inviteUrl: string,
  expiresAt: string | null,
  householdName?: string,
) {
  const expiry = expiresAt ? new Date(expiresAt) : null;
  const dateLabel =
    expiry && !Number.isNaN(expiry.getTime())
      ? expiry.toLocaleDateString(undefined, {
          weekday: "long",
          month: "long",
          day: "numeric",
        })
      : "7 days after it was created";
  const household = householdName ? ` “${householdName}”` : "";
  const subject = `Join our${household} household on Noticed`;
  const body = [
    `One link, one household: this invite lets one person join${household} on Noticed with their own account.`,
    "",
    inviteUrl,
    "",
    `It expires ${dateLabel} (7 days after creation), and stops working once accepted or revoked — after that, just create a new link here.`,
  ].join("\n");
  return { subject, body };
}

function invitationStatus(invitation: HouseholdInvitation, now: Date) {
  if (invitation.revoked_at) return "Revoked";
  if (invitation.accepted_at) return "Accepted";
  if (new Date(invitation.expires_at).getTime() <= now.getTime()) return "Expired";
  return "Active";
}

export default function InvitePanel({ householdId, householdName }: Props) {
  const [open, setOpen] = useState(false);
  const [invitations, setInvitations] = useState<HouseholdInvitation[]>([]);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [inviteExpiresAt, setInviteExpiresAt] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panelId = useId();
  const now = useClock();

  async function loadInvitations() {
    const result = await listHouseholdInvitations(householdId);
    if (result.error) {
      setError(result.error);
      return false;
    }
    setInvitations(result.data);
    setError(null);
    return true;
  }

  useEffect(() => {
    // Opening the panel intentionally triggers an external data refresh.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void loadInvitations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function createInvite() {
    if (loading) return;
    setLoading(true);
    setError(null);
    const result = await createHouseholdInvitation(householdId);
    if (result.error || !result.data) {
      setLoading(false);
      setError(result.error ?? "Could not create an invitation.");
      return;
    }

    // Keep the bearer token in the URL fragment so it is not sent in HTTP
    // request logs or Referer headers. The home page consumes the fragment
    // after hydration.
    const url = `${window.location.origin}/#invite=${encodeURIComponent(result.data.token)}`;
    setInviteUrl(url);
    setInviteId(result.data.invitationId);
    setInviteExpiresAt(result.data.expiresAt ?? null);
    await loadInvitations();
    setLoading(false);
  }

  async function copyInvite() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setError(null);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy the invitation link. Select the link and copy it manually.");
    }
  }

  async function copyInviteEmail() {
    if (!inviteUrl) return;
    const { subject, body } = buildInviteEmail(inviteUrl, inviteExpiresAt, householdName);
    try {
      await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
      setEmailCopied(true);
      setError(null);
      window.setTimeout(() => setEmailCopied(false), 2000);
    } catch {
      setError("Could not copy the invitation email. Select the draft and copy it manually.");
    }
  }

  async function revoke(invitationId: string) {
    if (revokingId) return;
    setRevokingId(invitationId);
    setError(null);
    const result = await revokeHouseholdInvitation(householdId, invitationId);
    if (result.error) {
      setError(result.error);
      setRevokingId(null);
      return;
    }
    await loadInvitations();
    setRevokingId(null);
  }

  // The URL alone is not enough: a revoked, accepted or expired invitation
  // must retire the prominent "Copy this link now" block, or the owner sends a
  // link that can never be accepted. The history list is the source of truth.
  const shownInvite = inviteId
    ? invitations.find((invitation) => invitation.invitation_id === inviteId)
    : null;
  const inviteUsable = Boolean(
    inviteUrl && shownInvite && invitationStatus(shownInvite, now) === "Active",
  );

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100"
        data-testid="invite-toggle"
      >
        <span>Invite someone to this household</span>
        <span className="text-zinc-500 dark:text-zinc-400" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>

      {open && (
        <div id={panelId} className="mt-4 flex flex-col gap-4 text-sm">
          <p className="text-zinc-600 dark:text-zinc-400">
            One link lets one person join this one household as a member. It
            expires 7 days after creation and can be revoked here — the email
            draft below explains the expiry.
          </p>
          <button
            type="button"
            onClick={createInvite}
            disabled={loading}
            aria-busy={loading}
            className="min-h-11 self-start rounded-md bg-zinc-900 px-3 py-2 font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300 dark:focus-visible:outline-zinc-100"
            data-testid="create-invite"
          >
            {loading ? "Creating…" : "Create invitation link"}
          </button>

          {inviteUrl && inviteUsable && (
            <div className="flex flex-col gap-2">
              <label htmlFor="invite-link" className="font-medium">
                Copy this link now
              </label>
              <div className="flex gap-2">
                <input
                  id="invite-link"
                  value={inviteUrl}
                  readOnly
                  className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-xs dark:border-zinc-700"
                  data-testid="invite-link"
                />
                <button
                  type="button"
                  onClick={copyInvite}
                  className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="flex flex-col gap-2 rounded-md bg-zinc-50 p-3 dark:bg-zinc-950">
                <p className="font-medium">Send it by email</p>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  One link lets one person join this one household. It expires{" "}
                  {inviteExpiresAt
                    ? `on ${new Date(inviteExpiresAt).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}`
                    : "7 days after creation"}{" "}
                  and stops working once accepted or revoked.
                </p>
                <label htmlFor="invite-email" className="sr-only">
                  Invitation email
                </label>
                <textarea
                  id="invite-email"
                  value={`Subject: ${buildInviteEmail(inviteUrl, inviteExpiresAt, householdName).subject}\n\n${buildInviteEmail(inviteUrl, inviteExpiresAt, householdName).body}`}
                  readOnly
                  rows={7}
                  className="w-full rounded-md border border-zinc-300 bg-transparent px-3 py-2 font-mono text-xs dark:border-zinc-700"
                  data-testid="invite-email"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={copyInviteEmail}
                    className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
                    data-testid="copy-invite-email"
                  >
                    {emailCopied ? "Copied" : "Copy email"}
                  </button>
                  <a
                    href={`mailto:?subject=${encodeURIComponent(buildInviteEmail(inviteUrl, inviteExpiresAt, householdName).subject)}&body=${encodeURIComponent(buildInviteEmail(inviteUrl, inviteExpiresAt, householdName).body)}`}
                    className="inline-flex min-h-11 items-center rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
                  >
                    Open in email app
                  </a>
                </div>
              </div>
            </div>
          )}

          {inviteUrl && !inviteUsable && (
            <p
              role="status"
              className="rounded-md bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:bg-zinc-950 dark:text-zinc-400"
            >
              That link is no longer active. Create a new one if you still need
              to invite someone.
            </p>
          )}

          {invitations.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <p className="font-medium">Invitation history</p>
              {invitations.map((invitation) => {
                const status = invitationStatus(invitation, now);
                return (
                  <div
                    key={invitation.invitation_id}
                    className="flex items-center justify-between gap-3 text-xs"
                  >
                    <span className="text-zinc-600 dark:text-zinc-400">
                      {status} · expires {new Date(invitation.expires_at).toLocaleDateString()}
                    </span>
                    {status === "Active" && (
                      <button
                        type="button"
                        onClick={() => revoke(invitation.invitation_id)}
                        disabled={revokingId !== null}
                        aria-busy={revokingId === invitation.invitation_id}
                        aria-label={
                          revokingId === invitation.invitation_id
                            ? "Revoking invitation"
                            : `Revoke the invitation expiring ${new Date(
                                invitation.expires_at,
                              ).toLocaleDateString()}`
                        }
                        className="min-h-11 px-1 font-medium text-red-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 dark:text-red-400"
                      >
                        {revokingId === invitation.invitation_id ? "Revoking…" : "Revoke"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {error && (
            <p role="alert" className="text-red-700 dark:text-red-400">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
