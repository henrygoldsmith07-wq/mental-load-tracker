"use client";

import { useId, useState } from "react";
import { changeAccountPassword } from "@/lib/account";

export default function PasswordPanel() {
  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [changing, setChanging] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const panelId = useId();

  function toggle() {
    setNote(null);
    setOpen((value) => !value);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (changing || !currentPassword || nextPassword.length < 10) return;
    setChanging(true);
    setNote(null);
    const result = await changeAccountPassword(currentPassword, nextPassword);
    setChanging(false);
    if (result.error || !result.data) {
      setNote({ text: result.error ?? "Could not change your password.", error: true });
      return;
    }
    setCurrentPassword("");
    setNextPassword("");
    const others = Math.max(0, result.data.revokedSessions - 1);
    setNote({ text: others > 0 ? "Password changed. Other devices signed out." : "Password changed.", error: false });
  }

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls={panelId} className="flex min-h-11 w-full items-center justify-between text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100">
        <span>Change password</span>
        <span className="text-zinc-500 dark:text-zinc-400" aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <form id={panelId} onSubmit={submit} className="mt-4 flex flex-col gap-3 text-sm">
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Other devices sign out. This one stays signed in.</p>
          <label className="flex flex-col gap-1.5">
            <span>Current password</span>
            <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700" />
          </label>
          <label className="flex flex-col gap-1.5">
            <span>New password</span>
            <input type="password" value={nextPassword} onChange={(e) => setNextPassword(e.target.value)} autoComplete="new-password" minLength={10} required className="rounded-md border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700" />
          </label>
          {note && (
            <p
              role={note.error ? "alert" : "status"}
              className={`text-xs ${note.error ? "text-red-700 dark:text-red-400" : "text-zinc-600 dark:text-zinc-400"}`}
            >
              {note.text}
            </p>
          )}
          <button type="submit" disabled={changing || !currentPassword || nextPassword.length < 10} className="min-h-11 self-start rounded-md border border-zinc-300 px-3 py-2 text-xs font-medium disabled:opacity-50 dark:border-zinc-700">
            {changing ? "Changing…" : "Change password"}
          </button>
        </form>
      )}
    </section>
  );
}
