"use client";

import { useMemo, useRef } from "react";
import type { Item, Membership } from "@/lib/types";
import { describeDrift, detectDrift } from "@/lib/responsibilities.mjs";
import { useClock } from "@/lib/ClockProvider";
import type { DriftObservation } from "@/lib/responsibilities.mjs";

export type Props = {
  items: Item[];
  membership: Membership | null;
  /** The standing responsibilities somebody has said is on them. */
  carries: Array<{ label: string; carried_by_user_id: string }>;
  /** The partner's id, derived from the record as the board already derives it. */
  partnerId: string | null;
  /**
   * Who belongs to this household, from the membership table.
   *
   * `partnerId` used to be the only gate, and it is read off the item record —
   * so a partner who joined and has not captured anything yet appears in no
   * row, the household reads as a household of one, and this panel goes silent
   * for precisely the households it was built for. The roster is the real
   * answer to "how many people"; `partnerId` remains as a fallback for when it
   * has not loaded.
   */
  members?: Array<{ user_id: string; display_name?: string }>;
  /** Declared by the caller, which is the ONLY way to say "this is on me". */
  onCarry: (label: string, carrying: boolean) => Promise<boolean> | boolean;
  /** Announce a successful claim; the claiming row is about to disappear. */
  onAnnounce?: (text: string) => void;
  busyLabels: Set<string>;
};

/**
 * The one thing a load tracker cannot see by counting.
 *
 * Every other panel measures how much, or how often. This one names a shape:
 * a standing responsibility that keeps coming back, that one person keeps
 * bringing up, and that nobody has ever said is on them. Those three facts
 * together are the specific thing that makes a load invisible, because until
 * somebody says a thing is theirs, there is no moment at which either person
 * could notice that they are the only one noticing it.
 *
 * What it deliberately does not do:
 *
 *   * Compare the two partners overall. It looks at one responsibility at a
 *     time, which is narrower than a fairness claim and much harder to
 *     misread as one.
 *   * Say whose problem it is. The record cannot know that, and guessing is how
 *     an observation becomes an accusation.
 *   * Offer to hand it to anybody. There is no target parameter anywhere in
 *     this product, so the only action here is putting it on yourself. The
 *     household moves a load by talking, and the app's whole job is to make
 *     the thing worth talking about visible.
 */
export default function ResponsibilityDrift({
  items,
  membership,
  carries,
  partnerId,
  members,
  onCarry,
  onAnnounce,
  busyLabels,
}: Props) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // Claiming a responsibility removes its row. Without this, the focused
  // button is unmounted and focus falls to the top of the document, and a
  // screen reader is told nothing about the one core forward action.
  async function claim(label: string) {
    const saved = await onCarry(label, true);
    if (!saved) return;
    onAnnounce?.(`You have got this: ${label}`);
    headingRef.current?.focus();
  }

  // One clock for this screen, so the "over N weeks" wording cannot disagree
  // with itself across a week boundary mid-render.
  const now = useClock();

  // A household needs two real people before "all of this noticing is on one of
  // you" means anything. That count comes from the ROSTER, not from the item
  // record: silence in the record is the evidence for this panel, not the
  // absence of a partner. Falling back to `partnerId` keeps the old behaviour
  // when the roster has not loaded, and still never invents a second person.
  const gate = useMemo(() => {
    if (members && members.length > 0) return members;
    if (membership && partnerId) return [membership, { user_id: partnerId }];
    return [];
  }, [members, membership, partnerId]);

  const observations = useMemo(
    () =>
      detectDrift(items, carries, { now, members: gate }).observations as DriftObservation[],
    [carries, gate, items, now],
  );

  const viewerId = membership?.user_id ?? null;

  if (observations.length === 0) return null;

  return (
    <section
      aria-labelledby="responsibility-drift-title"
      data-testid="responsibility-drift"
      className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        Nobody has said who has it
      </p>
      <h2 id="responsibility-drift-title" ref={headingRef} tabIndex={-1} className="mt-1 text-lg font-semibold focus:outline-none">
        Things that keep coming back
      </h2>
      <p className="mt-1 max-w-xl text-sm text-zinc-600 dark:text-zinc-400">
        A standing job nobody has put their name to. Read from what has been
        noticed, not from what has been done.
      </p>

      <ul className="mt-4 space-y-4">
        {observations.map((observation) => {
          const busy = busyLabels.has(observation.label);
          // The sentence comes from `describeDrift`, which is the only place in
          // the codebase allowed to put this sentence together. The only
          // change here is the name — "you" reads better than your own name in
          // a sentence addressed to you, and everything else stays identical
          // so this panel cannot disagree with the wording the tests police.
          const mine = observation.noticedMostlyBy.userId === viewerId;
          const spoken = mine
            ? { ...observation, noticedMostlyBy: { ...observation.noticedMostlyBy, name: "you" } }
            : observation;
          return (
            <li key={observation.id} data-testid="drift-observation">
              <p className="text-sm">{describeDrift(spoken)}</p>
              {observation.alsoNoticedBy.length > 0 ? (
                <p className="mt-1 text-xs text-zinc-500">
                  Also noticed by {observation.alsoNoticedBy.join(", ")}.
                </p>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => void claim(observation.label)}
                aria-label={`I have got this: ${observation.label}`}
                data-testid={`drift-carry-${observation.id}`}
                className="mt-2 min-h-11 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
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