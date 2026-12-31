"use client";

import { useMemo } from "react";
import type { Item } from "@/lib/types";
import { buildNoticeBalance } from "@/lib/longitudinal.mjs";
import { useClock } from "@/lib/ClockProvider";
import type { NoticeBalance } from "@/lib/longitudinal.mjs";

export type Props = { items: Item[] };

/**
 * What the record shows over time, with the amount of thinking labelled.
 *
 * Most tools that show a trend do not distinguish "we counted this" from "we
 * compared this" from "we think this might mean it", so every sentence arrives
 * with the same confidence. This panel separates them by construction: each row
 * says which tier it is, and an interpretation is only ever rendered as a
 * question, sitting beneath the observation it came from.
 *
 * That is not decoration. A household arguing about a mental-load app is
 * almost always arguing about which of those three things was actually claimed,
 * and the fastest way out of that argument is being able to point at the tier.
 */
export default function LongitudinalNoticeBalance({ items }: Props) {
  // One clock, so two rows cannot straddle a week boundary and disagree.
  const now = useClock();

  const balance = useMemo(
    () => buildNoticeBalance(items, { now }) as NoticeBalance,
    [items, now],
  );

  if (balance.facts.length === 0) return null;

  const [first, ...rest] = balance.facts;

  return (
    <section
      aria-labelledby="longitudinal-title"
      data-testid="longitudinal-balance"
      className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        Over these weeks
      </p>
      <h2 id="longitudinal-title" className="mt-1 text-lg font-semibold">
        What the record actually shows
      </h2>
      <p className="mt-1 max-w-xl text-sm text-zinc-600 dark:text-zinc-400">
        Counted first, compared second, and only ever offered as a question.
        Nothing here is a score, and nothing compares the two of you.
      </p>

      <FactRow fact={first!} />
      {rest.map((fact) => (
        <FactRow key={fact.id} fact={fact} />
      ))}

      {balance.observations.length > 0 ? (
        <div className="mt-5 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Compared with before
          </p>
          {balance.observations.map((observation) => (
            <div key={observation.id} className="mt-2" data-testid="longitudinal-observation">
              <p className="text-sm">{observation.label}.</p>
              {/* The method is printed, not hidden in a tooltip. A comparison
                  you cannot check is indistinguishable from an opinion. */}
              <p className="mt-0.5 text-xs text-zinc-500">{observation.method}</p>
            </div>
          ))}
        </div>
      ) : null}

      {balance.offers.length > 0 ? (
        <div className="mt-5 border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            Worth checking
          </p>
          {balance.offers.map((offer) => (
            <p key={offer.id} className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">
              {offer.question}
            </p>
          ))}
        </div>
      ) : null}

      {!balance.hasEnoughHistory ? (
        <p className="mt-4 text-xs text-zinc-500">
          There is not enough history yet to compare these weeks with earlier
          ones, so nothing is compared.
        </p>
      ) : null}
    </section>
  );
}

/** One counted fact. Deliberately no bar, no share and no percentage. */
function FactRow({ fact }: { fact: NoticeBalance["facts"][number] }) {
  return (
    <div className="mt-3 flex items-start justify-between gap-4" data-testid="longitudinal-fact">
      <div className="min-w-0">
        <p className="text-sm leading-5">
          <span className="font-medium">{fact.label}</span>
          {fact.detail ? (
            <span className="text-zinc-600 dark:text-zinc-400"> — {fact.detail}</span>
          ) : null}
        </p>
      </div>
      <span className="shrink-0 text-xl font-semibold leading-none tabular-nums tracking-tight">
        {fact.value}
      </span>
    </div>
  );
}