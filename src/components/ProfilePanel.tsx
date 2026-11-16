"use client";

import { useId, useState } from "react";
import type { Membership } from "@/lib/types";
import { IDENTITY_COLORS } from "@/lib/types";
import { updateHouseholdProfile } from "@/lib/account";

type Props = {
  membership: Membership;
  onMembershipChanged: () => void | Promise<void>;
};

export default function ProfilePanel({ membership, onMembershipChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(membership.display_name);
  const [color, setColor] = useState(membership.color);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const panelId = useId();

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      setName(membership.display_name);
      setColor(membership.color);
      setNote(null);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    setNote(null);
    const result = await updateHouseholdProfile(membership.household_id, trimmed, color);
    setSaving(false);
    if (result.error) {
      setNote({ text: result.error, error: true });
      return;
    }
    setNote({ text: "Saved.", error: false });
    await onMembershipChanged();
  }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls={panelId} className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100">
        <span>Your profile in this household</span>
        <span className="text-zinc-500 dark:text-zinc-400" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <form id={panelId} onSubmit={save} className="mt-4 flex flex-col gap-3 text-sm">
          <label className="flex flex-col gap-1.5">
            <span>Your name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={30} required className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700" />
          </label>
          <fieldset className="flex flex-col gap-1.5">
            <legend>Your colour</legend>
            <div className="mt-1 flex gap-2">
              {IDENTITY_COLORS.map(({ hex, name: colorName }) => (
                <button key={hex} type="button" onClick={() => setColor(hex)} aria-label={`Choose ${colorName}`} aria-pressed={color === hex} style={{ backgroundColor: hex }} className={`h-11 w-11 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${color === hex ? "ring-2 ring-offset-2 ring-zinc-900 dark:ring-offset-black dark:ring-zinc-100" : ""}`} />
              ))}
            </div>
          </fieldset>
          {note && (
            <p
              role={note.error ? "alert" : "status"}
              className={`text-xs ${note.error ? "text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"}`}
            >
              {note.text}
            </p>
          )}
          <button type="submit" disabled={saving || !name.trim()} className="min-h-11 self-start rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium disabled:opacity-50 dark:border-zinc-700">
            {saving ? "Saving…" : "Save profile"}
          </button>
        </form>
      )}
    </section>
  );
}

