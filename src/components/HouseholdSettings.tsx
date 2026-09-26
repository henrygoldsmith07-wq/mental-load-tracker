"use client";

import { useEffect, useId, useState } from "react";
import {
  deleteHousehold,
  leaveHousehold,
  listHouseholdMembers,
  removeHouseholdMember,
  transferHouseholdOwnership,
} from "@/lib/household";
import type { HouseholdMember, Membership } from "@/lib/types";

type Props = {
  membership: Membership;
  onChanged: () => void | Promise<void>;
};

export default function HouseholdSettings({ membership, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [action, setAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panelId = useId();

  async function refreshMembers() {
    setLoading(true);
    const result = await listHouseholdMembers(membership.household_id);
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setMembers(result.data);
    setError(null);
  }

  useEffect(() => {
    if (open) void refreshMembers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, membership.household_id]);

  async function run(
    key: string,
    actionFn: () => Promise<{ data: boolean | null; error: string | null }>,
  ) {
    if (action) return;
    setAction(key);
    setError(null);
    const result = await actionFn();
    if (result.error) {
      setError(result.error);
      setAction(null);
      return;
    }
    await onChanged();
    await refreshMembers();
    setAction(null);
  }

  const partner = members.find((member) => member.user_id !== membership.user_id);

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center justify-between text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100"
      >
        <span>Household settings</span>
        <span className="text-zinc-500" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div id={panelId} className="mt-4 flex flex-col gap-4 text-sm">
          {loading && members.length === 0 ? (
            <p role="status" className="text-zinc-500">Loading household…</p>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <p className="font-medium">Members</p>
                {members.map((member) => (
                  <div
                    key={member.user_id}
                    className="flex items-center justify-between gap-3 rounded-md border border-zinc-100 px-3 py-2 dark:border-zinc-900"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: member.color }}
                        aria-hidden="true"
                      />
                      <span>
                        {member.user_id === membership.user_id ? "You" : member.display_name}
                        <span className="ml-2 text-xs text-zinc-500">· {member.role}</span>
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {membership.role === "owner" && partner && (
                <div className="flex flex-wrap gap-2 border-t border-zinc-100 pt-3 dark:border-zinc-900">
                  <button
                    type="button"
                    disabled={action !== null}
                    onClick={() => {
                      if (!window.confirm(`Transfer household ownership to ${partner.display_name}?`)) return;
                      void run("transfer", () =>
                        transferHouseholdOwnership(membership.household_id, partner.user_id),
                      );
                    }}
                    className="min-h-11 rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium disabled:opacity-50 dark:border-zinc-700"
                  >
                    {action === "transfer" ? "Transferring…" : "Transfer ownership"}
                  </button>
                  <button
                    type="button"
                    disabled={action !== null}
                    onClick={() => {
                      if (!window.confirm(`Remove ${partner.display_name} from this household?`)) return;
                      void run("remove", () =>
                        removeHouseholdMember(membership.household_id, partner.user_id),
                      );
                    }}
                    className="min-h-11 rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400"
                  >
                    {action === "remove" ? "Removing…" : "Remove member"}
                  </button>
                </div>
              )}

              {membership.role === "member" && (
                <button
                  type="button"
                  disabled={action !== null}
                  onClick={() => {
                    if (!window.confirm("Leave this household? Your account will no longer see its board.")) return;
                    void run("leave", () => leaveHousehold(membership.household_id));
                  }}
                  className="min-h-11 self-start rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400"
                >
                  {action === "leave" ? "Leaving…" : "Leave household"}
                </button>
              )}

              {membership.role === "owner" && (
                <div className="border-t border-zinc-100 pt-3 dark:border-zinc-900">
                  <button
                    type="button"
                    disabled={action !== null}
                    onClick={() => {
                      if (!window.confirm("Delete this household and all of its Noticed data? This cannot be undone.")) return;
                      void run("delete", () => deleteHousehold(membership.household_id));
                    }}
                    className="min-h-11 rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400"
                  >
                    {action === "delete" ? "Deleting…" : "Delete household"}
                  </button>
                </div>
              )}
            </>
          )}

          {error && <p role="alert" className="text-red-700 dark:text-red-400">{error}</p>}
        </div>
      )}
    </section>
  );
}
