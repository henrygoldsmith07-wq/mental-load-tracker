"use client";

import { useDisplayPrefs } from "@/lib/displayPrefs";

export default function DisplayPanel() {
  const { prefs, set, ready } = useDisplayPrefs();
  if (!ready) return null;
  const row = "flex items-center justify-between gap-3 py-2";
  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <h3 className="text-sm font-semibold">Reading comfort</h3>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">Stays on this device. Nothing leaves the household.</p>
      <div className="mt-2 flex flex-col text-sm">
        <label className={row}>
          <span>Larger text</span>
          <input type="checkbox" checked={prefs.largeText} onChange={(e) => set({ largeText: e.target.checked })} className="h-5 w-5" />
        </label>
        <label className={row}>
          <span>Reduce motion</span>
          <input type="checkbox" checked={prefs.reduceMotion} onChange={(e) => set({ reduceMotion: e.target.checked })} className="h-5 w-5" />
        </label>
        <label className={row}>
          <span>Higher contrast</span>
          <input type="checkbox" checked={prefs.highContrast} onChange={(e) => set({ highContrast: e.target.checked })} className="h-5 w-5" />
        </label>
      </div>
    </section>
  );
}
