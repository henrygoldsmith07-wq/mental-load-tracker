"use client";

import { useDisplayPrefs } from "@/lib/displayPrefs";

export default function DisplayPanel() {
  const { prefs, set, ready } = useDisplayPrefs();
  if (!ready) return null;
  // The row is the target: a label wraps the checkbox, so tapping the words
  // toggles it, and the row is what has to be big enough to hit. These are
  // the reading-comfort switches — the ones somebody reaches for precisely
  // because the default text is hard for them — so the control that helps
  // them must not itself be a 20px target.
  const row = "flex min-h-11 items-center justify-between gap-3 py-2";
  const box =
    "h-6 w-6 shrink-0 accent-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:accent-zinc-100 dark:focus-visible:outline-zinc-100";
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <h3 className="text-sm font-semibold">Reading comfort</h3>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Stays on this device. Nothing leaves the household.</p>
      <div className="mt-2 flex flex-col text-sm">
        <label className={row}>
          <span>Larger text</span>
          <input type="checkbox" checked={prefs.largeText} onChange={(e) => set({ largeText: e.target.checked })} className={box} />
        </label>
        <label className={row}>
          <span>Reduce motion</span>
          <input type="checkbox" checked={prefs.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })} className={box} />
        </label>
        <label className={row}>
          <span>Higher contrast</span>
          <input type="checkbox" checked={prefs.highContrast} onChange={(e) => set({ highContrast: e.target.checked })} className={box} />
        </label>
      </div>
    </section>
  );
}
