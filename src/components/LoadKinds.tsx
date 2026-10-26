"use client";

import { useMemo } from "react";
import type { Item } from "@/lib/types";
import { buildKindObservation, kindBreakdown } from "@/lib/loadKinds.mjs";

type KindRow = {
  id: string;
  label: string;
  blurb: string;
  count: number;
  share: number;
  invisible: boolean;
  people: { key: string; userId: string | null; name: string; count: number }[];
};

type Breakdown = {
  ready: boolean;
  classified: number;
  unclassified: number;
  needed: number;
  kinds: KindRow[];
  invisibleCount: number;
  invisibleShare: number;
};

type Observation = { id: string; kind: string; observation: string; starter: string } | null;

export type Props = {
  items: Item[];
};

/**
 * The kind of work, not the topic of it.
 *
 * The themes panel already answers "what is this about". This answers the
 * question that makes household labour invisible in the first place: how much
 * of it is anticipating and keeping track — work that produces nothing anyone
 * can point at — rather than deciding or working something out.
 *
 * Stays an observation. No score, no ranking to win, and the only action is a
 * sentence the pair can say out loud.
 */
export default function LoadKinds({ items }: Props) {
  const breakdown = useMemo(() => kindBreakdown(items) as Breakdown, [items]);
  const observation = useMemo(() => buildKindObservation(items) as Observation, [items]);

  if (breakdown.classified === 0) return null;

  return (
    <section
      aria-labelledby="load-kinds-title"
      className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Kind of work</p>
      <h2 id="load-kinds-title" className="mt-1 text-lg font-semibold">
        Not what it was about — what it took
      </h2>
      <p className="mt-1 max-w-xl text-sm text-zinc-600 dark:text-zinc-400">
        Anticipating and keeping track leave nothing behind to point at. Deciding and working
        something out do. Read from the words already on the board.
      </p>

      {!breakdown.ready ? (
        <p className="mt-3 text-sm text-zinc-500">
          {breakdown.needed} more capture{breakdown.needed === 1 ? "" : "s"} before the split means
          anything.
        </p>
      ) : null}

      <ul className="mt-4 space-y-2.5">
        {breakdown.kinds.map((kind) => (
          <li key={kind.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-sm">
              <span className="font-medium">
                {kind.label}
                {/* The margin spaces this on screen and nothing spaced it in
                    the text, so the row read and copied as "Admin· leaves no
                    trace". A margin is not a space. */}
                {kind.invisible ? (
                  <>
                    {" "}
                    <span className="ml-1.5 text-xs font-normal text-zinc-500">
                      · leaves no trace
                    </span>
                  </>
                ) : null}
              </span>
              <span className="text-xs tabular-nums text-zinc-500">
                {kind.count}
                {breakdown.ready ? ` · ${Math.round(kind.share * 100)}%` : ""}
              </span>
            </div>
            <div
              className="mt-1 h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
              role="img"
              aria-label={`${kind.label}: ${kind.count} of ${breakdown.classified} classified captures`}
            >
              <div
                className={`h-full rounded-full ${kind.invisible ? "bg-zinc-900 dark:bg-zinc-100" : "bg-zinc-400 dark:bg-zinc-600"}`}
                style={{ width: `${Math.round(kind.share * 100)}%` }}
              />
            </div>
            {kind.people.length > 0 ? (
              <p className="mt-1 text-xs text-zinc-500">
                {kind.people.map((person) => `${person.name} ${person.count}`).join(" · ")}
              </p>
            ) : (
              <p className="mt-1 text-xs text-zinc-400">Nothing yet</p>
            )}
          </li>
        ))}
      </ul>

      {breakdown.unclassified > 0 ? (
        <p className="mt-3 text-xs text-zinc-500">
          {breakdown.unclassified} capture{breakdown.unclassified === 1 ? " was" : "s were"} too
          short to read either way, and {breakdown.unclassified === 1 ? "is" : "are"} left out rather
          than guessed at.
        </p>
      ) : null}

      {observation ? (
        <div className="mt-4 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="text-sm">{observation.observation}</p>
          <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">“{observation.starter}”</p>
        </div>
      ) : null}
    </section>
  );
}
