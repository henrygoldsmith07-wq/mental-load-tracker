"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import LoadingSkeleton from "@/components/LoadingSkeleton";
import {
  deleteHousehold,
  leaveHousehold,
  listHouseholdAuditEvents,
  listHouseholdMembers,
  removeHouseholdMember,
  transferHouseholdOwnership,
} from "@/lib/household";
import type {
  HouseholdAuditEvent,
  HouseholdMember,
  Membership,
} from "@/lib/types";

type Props = {
  membership: Membership;
  onHouseholdExit: () => void;
  onMembershipChanged: () => void | Promise<void>;
};

type Confirmation =
  | { kind: "leave" }
  | { kind: "delete" }
  | { kind: "remove"; member: HouseholdMember }
  | { kind: "transfer"; member: HouseholdMember }
  | null;

const ACTION_LABELS: Record<string, string> = {
  invite_created: "Invitation created",
  invite_accepted: "Invitation accepted",
  invite_revoked: "Invitation revoked",
  member_joined: "Partner joined",
  member_removed: "Partner left or was removed",
  role_changed: "Role changed",
  ownership_transferred: "Ownership transferred",
  household_created: "Household created",
  household_deleted: "Household deleted",
  household_renamed: "Household renamed",
  account_password_changed: "Password changed",
};

export default function HouseholdSettings({
  membership,
  onHouseholdExit,
  onMembershipChanged,
}: Props) {
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [events, setEvents] = useState<HouseholdAuditEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const panelId = useId();
  const confirmTitleId = useId();
  const confirmTitleRef = useRef<HTMLParagraphElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // The confirmation is the last safeguard before deleting a shared board or
  // removing a partner. A screen reader must be told WHICH action is being
  // confirmed, and focus must not stay on the trigger behind the new content.
  useEffect(() => {
    if (!confirmation) return;
    if (!returnFocusRef.current) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
    }
    confirmTitleRef.current?.focus();
  }, [confirmation]);

  function cancelConfirmation() {
    setConfirmation(null);
    const trigger = returnFocusRef.current;
    returnFocusRef.current = null;
    trigger?.focus();
  }

  const partner = useMemo(
    () => members.find((member) => member.user_id !== membership.user_id) ?? null,
    [members, membership.user_id],
  );

  async function refresh() {
    setLoading(true);
    const memberResult = await listHouseholdMembers(membership.household_id);
    if (memberResult.error) {
      setError(memberResult.error);
      setLoading(false);
      return;
    }
    setMembers(memberResult.data);

    if (membership.role === "owner") {
      const auditResult = await listHouseholdAuditEvents(membership.household_id);
      if (auditResult.error) {
        setError(auditResult.error);
      } else {
        setEvents(auditResult.data);
        setError(null);
      }
    } else {
      setEvents([]);
      setError(null);
    }
    setLoading(false);
  }

  // Refresh happens when the disclosure is opened by the user rather than in
  // an effect: server state is re-read on the interaction that needs it.
  function toggleOpen() {
    const next = !open;
    setOpen(next);
    setConfirmation(null);
    if (next) void refresh();
  }

  async function confirmAction() {
    if (!confirmation || busy) return;
    setBusy(true);
    setError(null);

    if (confirmation.kind === "leave") {
      const result = await leaveHousehold(membership.household_id);
      if (!result.error) {
        onHouseholdExit();
        return;
      }
      setError(result.error);
    } else if (confirmation.kind === "delete") {
      const result = await deleteHousehold(membership.household_id);
      if (!result.error) {
        onHouseholdExit();
        return;
      }
      setError(result.error);
    } else if (confirmation.kind === "remove") {
      const result = await removeHouseholdMember(
        membership.household_id,
        confirmation.member.user_id,
      );
      if (!result.error) {
        setConfirmation(null);
        await refresh();
        setBusy(false);
        return;
      }
      setError(result.error);
    } else if (confirmation.kind === "transfer") {
      const result = await transferHouseholdOwnership(
        membership.household_id,
        confirmation.member.user_id,
      );
      if (!result.error) {
        setConfirmation(null);
        await onMembershipChanged();
        setOpen(false);
        setBusy(false);
        return;
      }
      setError(result.error);
    }

    setBusy(false);
  }

  const confirmationCopy =
    confirmation?.kind === "delete"
      ? {
          title: "Delete this household?",
          body: "This permanently deletes the shared board, its captures, invitations, study assignment, and household history.",
          action: "Delete household",
        }
      : confirmation?.kind === "leave"
        ? {
            title: "Leave this household?",
            body: "You will lose access to the shared board. The household and your partner’s access stay in place.",
            action: "Leave household",
          }
        : confirmation?.kind === "remove"
          ? {
              title: `Remove ${confirmation.member.display_name}?`,
              body: "They will immediately lose access to this household. Existing captures stay in the shared history.",
              action: "Remove partner",
            }
          : confirmation?.kind === "transfer"
            ? {
                title: `Make ${confirmation.member.display_name} the owner?`,
                body: "They will control invitations and household administration. You will remain a member.",
                action: "Transfer ownership",
              }
            : null;

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100"
      >
        <span>Household settings</span>
        <span className="text-zinc-500 dark:text-zinc-400" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>

      {open && (
        <div id={panelId} className="mt-4 flex flex-col gap-4 text-sm">
          {loading ? (
            <div role="status" className="flex w-full flex-col gap-3">
              <span className="sr-only">Loading household settings…</span>
              <LoadingSkeleton rows={2} />
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <p className="font-medium">People</p>
                {members.map((member) => (
                  <div
                    key={member.user_id}
                    className="flex items-center justify-between gap-3 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-950"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-4 w-4 shrink-0 rounded-full"
                        style={{ backgroundColor: member.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate">
                        {member.display_name}
                        {member.user_id === membership.user_id ? " (you)" : ""}
                      </span>
                    </div>
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      {member.role}
                    </span>
                  </div>
                ))}
              </div>

              {membership.role === "owner" && partner && (
                <div className="flex flex-wrap gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setConfirmation({ kind: "transfer", member: partner })}
                    disabled={busy}
                    className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-50 dark:border-zinc-700 dark:focus-visible:outline-zinc-100"
                  >
                    Transfer ownership
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmation({ kind: "remove", member: partner })}
                    disabled={busy}
                    className="min-h-11 rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400"
                  >
                    Remove partner
                  </button>
                </div>
              )}

              {membership.role === "member" && (
                <button
                  type="button"
                  onClick={() => setConfirmation({ kind: "leave" })}
                  disabled={busy}
                  className="min-h-11 self-start rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400"
                >
                  Leave household
                </button>
              )}

              {membership.role === "owner" && (
                <>
                  {events.length > 0 && (
                    <div className="flex flex-col gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                      <p className="font-medium">Recent household history</p>
                      <ul className="flex flex-col gap-1 text-xs text-zinc-600 dark:text-zinc-400">
                        {events.slice(0, 6).map((event) => (
                          <li key={event.id}>
                            {ACTION_LABELS[event.action] ?? "Household changed"} ·{" "}
                            {new Date(event.created_at).toLocaleDateString()}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setConfirmation({ kind: "delete" })}
                      disabled={busy}
                      className="min-h-11 rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400"
                    >
                      Delete household
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {confirmationCopy && (
            <div
              role="alertdialog"
              aria-modal="false"
              aria-labelledby={confirmTitleId}
              className="flex flex-col gap-3 rounded-md border border-red-200 bg-red-50 p-3 dark:border-red-950 dark:bg-red-950"
            >
              <div>
                <p
                  id={confirmTitleId}
                  ref={confirmTitleRef}
                  tabIndex={-1}
                  className="font-medium text-red-900 dark:text-red-100 focus:outline-none"
                >
                  {confirmationCopy.title}
                </p>
                <p className="mt-1 text-xs text-red-800 dark:text-red-200">
                  {confirmationCopy.body}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void confirmAction()}
                  disabled={busy}
                  aria-busy={busy}
                  className="min-h-11 rounded-md bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {busy ? "Working…" : confirmationCopy.action}
                </button>
                <button
                  type="button"
                  onClick={cancelConfirmation}
                  disabled={busy}
                  className="min-h-11 rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-800 disabled:opacity-50 dark:border-red-900 dark:text-red-200"
                >
                  Cancel
                </button>
              </div>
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
