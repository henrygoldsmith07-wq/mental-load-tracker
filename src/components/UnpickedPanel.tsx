"use client";

import { useMemo, useRef } from "react";
import type { Item, Membership } from "@/lib/types";
import { buildUnpicked, describeUnpicked } from "@/lib/unpicked.mjs";
import { relativeTime } from "@/lib/date";
import { useClock } from "@/lib/ClockProvider";

export type Props = {
  items: Item[];
  membership: Membership | null;
  /**
   * The standing responsibilities somebody has said is on them. A row covered
   * by one is held, not unpicked — the feed and the review already say so, and
   * this panel must not contradict them about the same arrangement.
   */
  carries?: Array<{ label: string; carried_by_user_id: string }>;
  /** The partner's id, derived from the record as the board already derives it. */
  partnerId: string | null;
  /**
   * Who belongs to this household, from the membership table. Same gate
   * reasoning as ResponsibilityDrift: the roster is the real answer to "how
   * many people", and `partnerId` is the fallback before it loads.
   */
  members?: Array<{ user_id: string; display_name?: string }>;
  /** Put it on yourself — the only action this panel ever offers. */
  onCarry: (id: string, carrying: boolean) => Promise<boolean> | boolean;
  /** Announce a successful claim; the claiming row is about to disappear. */
  onAnnounce?: (text: string) => void;
  /** Items whose carry write is in flight, shared with the feed's buttons. */
  mutatingItemIds?: ReadonlySet<string>;
};

/**
 * "Noticed but never picked up."
 *
 * The product's most honest limitation is that it knows who *noticed* a thing,
 * not who *did* it — and the bridge between the two, the self-declared carry,
 * has thin coverage by design. Rather than hide that, this panel surfaces the
 * gap itself: work that has been sitting in one person's head — remembering it
 * needs doing — without ever getting a name against it is exactly the
 * invisible load the whole product is about.
 *
 * What it deliberately does not do, mirroring ResponsibilityDrift:
 *
 *   * Blame anybody. It states what the record shows — open, unclaimed,
 *     past a grace period — and names the noticer as a fact, never as fault.
 *   * Assign anything. There is no target parameter here either; the only
 *     action is putting it on yourself.
 *   * Speak for a solo household. `buildUnpicked` returns null below two
 *     members, because for one person this would just be a to-do list.
 */
export default function UnpickedPanel({
  items,
  membership,
  carries = [],
  partnerId,
  members,
  onCarry,
  onAnnounce,
  mutatingItemIds,
}: Props) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // The row disappears once claimed; keep focus in the panel and say what
  // happened rather than dropping a keyboard user at the top of the document.
  async function claim(id: string, text: string) {
    const saved = await onCarry(id, true);
    if (!saved) return;
    onAnnounce?.(`You have got this: ${text}`);
    headingRef.current?.focus();
  }

  // One clock for this screen, so ages cannot disagree across a boundary.
  const now = useClock();

  const gate = useMemo(() => {
    if (members && members.length > 0) return members;
    if (membership && partnerId) return [membership, { user_id: partnerId }];
    return [];
  }, [members, membership, partnerId]);

  const unpicked = useMemo(
    () => buildUnpicked(items, gate, now, carries),
    [carries, gate, items, now],
  );

  const viewerId = membership?.user_id ?? null;

  if (!unpicked) return null;

  // Same "you" substitution as the drift panel: your own name reads worse than
  // a pronoun in a sentence addressed to you, and nothing else changes.
  const concentration =
    unpicked.concentration?.userId === viewerId && unpicked.concentration
      ? { ...unpicked.concentration, name: "you" }
      : unpicked.concentration;
  const lead = describeUnpicked(concentration ? { ...unpicked, concentration } : unpicked);

  return (
    <section
      aria-labelledby="unpicked-title"
      data-testid="unpicked-panel"
      className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        Sitting on the board
      </p>
      <h2 id="unpicked-title" ref={headingRef} tabIndex={-1} className="mt-1 text-lg font-semibold focus:outline-none">
        Noticed, and not picked up yet
      </h2>
      <p className="mt-1 max-w-xl text-sm text-zinc-600 dark:text-zinc-400">
        {lead} Nothing here is anybody&apos;s job until somebody says it is.
      </p>

      <ul className="mt-4 space-y-3">
        {unpicked.items.map((item) => {
          const busy = mutatingItemIds?.has(item.id) ?? false;
          return (
            <li
              key={item.id}
              data-testid={`unpicked-${item.id}`}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"
            >
              <span className="min-w-0 flex-1 text-sm">{item.text}</span>
              <span className="shrink-0 text-xs text-zinc-500">
                {relativeTime(item.created_at, now)}
                {item.noticed_by ? ` · noticed by ${item.noticed_by}` : ""}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void claim(item.id, item.text)}
                aria-label={`I have got this: ${item.text}`}
                data-testid={`unpicked-carry-${item.id}`}
                className="min-h-11 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                {busy ? "Saving…" : "I have got this"}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
