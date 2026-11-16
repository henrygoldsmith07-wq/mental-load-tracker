"use client";

import { useId, useState } from "react";
import type { Membership } from "@/lib/types";
import { renameHousehold } from "@/lib/account";

export default function HouseholdNamePanel({ membership, onRenamed }: { membership: Membership; onRenamed: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(membership.household_name);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const panelId = useId();
  const isOwner = membership.role === "owner";

  function toggle() {
    // A stale "Saved." or old error from the last visit must not greet someone
    // reopening the panel — it reads as a fresh answer about this edit.
    setNote(null);
    setOpen((value) => !value);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setNote(null);
    const result = await renameHousehold(membership.household_id, trimmed);
    setSaving(false);
    if (result.error) {
      setNote({ text: result.error, error: true });
      return;
    }
    setNote({ text: "Saved.", error: false });
    await onRenamed();
  }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls={panelId} className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100">
        <span>Household name</span>
        <span className="text-zinc-500 dark:text-zinc-400" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        isOwner ? (
          <form id={panelId} onSubmit={save} className="mt-4 flex flex-col gap-3 text-sm">
            <label className="flex flex-col gap-1.5">
              <span>Name both of you see</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700" />
            </label>
            {note && (
              <p
                role={note.error ? "alert" : "status"}
                className={`text-xs ${note.error ? "text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"}`}
              >
                {note.text}
              </p>
            )}
            <button type="submit" disabled={saving || !name.trim()} className="min-h-11 self-start rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium disabled:opacity-50 dark:border-zinc-700">
              {saving ? "Saving…" : "Save name"}
            </button>
          </form>
        ) : (
          <p id={panelId} className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">Only the household owner can rename it. Yours is {membership.household_name}.</p>
        )
      )}
    </section>
  );
}
