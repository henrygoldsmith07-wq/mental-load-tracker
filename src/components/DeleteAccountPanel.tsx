"use client";

import { useId, useState } from "react";
import { deleteOwnAccount, fetchAccountRequirements, type AccountRequirements } from "@/lib/account";

export default function DeleteAccountPanel({ onAccountDeleted }: { onAccountDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [requirements, setRequirements] = useState<AccountRequirements | null>(null);
  const [checking, setChecking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelId = useId();

  async function check() {
    setChecking(true);
    setError(null);
    const result = await fetchAccountRequirements();
    setChecking(false);
    if (result.error || !result.data) {
      setError(result.error ?? "Could not check your account.");
      return;
    }
    setRequirements(result.data);
  }

  async function remove(deleteHouseholds: boolean) {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    const result = await deleteOwnAccount(deleteHouseholds);
    if (result.error) {
      setError(result.error);
      setDeleting(false);
      return;
    }
    onAccountDeleted();
  }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={panelId} className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100">
        <span>Delete account</span>
        <span className="text-zinc-500 dark:text-zinc-400" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div id={panelId} className="mt-4 flex flex-col gap-3 text-sm">
          {!requirements ? (
            <>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Final. Captures stay in shared history.</p>
              <button type="button" onClick={() => void check()} disabled={checking} className="min-h-11 self-start rounded-md border border-red-300 px-3 py-2 text-xs font-medium text-red-700 disabled:opacity-50 dark:border-red-900 dark:text-red-400">
                {checking ? "Checking…" : "Delete my account…"}
              </button>
            </>
          ) : requirements.canDelete ? (
            <div className="flex gap-2">
              <button type="button" disabled={deleting} onClick={() => void remove(false)} className="min-h-11 rounded-md bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                {deleting ? "Deleting…" : "Delete my account"}
              </button>
              <button type="button" disabled={deleting} onClick={() => setRequirements(null)} className="min-h-11 rounded-md border border-red-300 px-3 py-2 text-xs font-medium disabled:opacity-50 dark:border-red-900">
                Cancel
              </button>
            </div>
          ) : (
            <>
              <p className="text-xs">You own a household your partner is still in. Transfer ownership or delete the household first.</p>
              {requirements.reason === "sole_owner" && (
                <button type="button" disabled={deleting} onClick={() => void remove(true)} className="min-h-11 self-start rounded-md bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                  {deleting ? "Deleting…" : "Delete account and household together"}
                </button>
              )}
              <button type="button" disabled={deleting} onClick={() => setRequirements(null)} className="min-h-11 self-start rounded-md border border-red-300 px-3 py-2 text-xs font-medium disabled:opacity-50 dark:border-red-900">
                Cancel
              </button>
            </>
          )}
          {error && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{error}</p>}
        </div>
      )}
    </section>
  );
}
