"use client";

import { useState } from "react";
import type { Item } from "@/lib/types";
import { RESOLUTION_SCOPES, SCOPE_LABELS, isResolutionScope } from "@/lib/attribution.mjs";
import { describeCarry } from "@/lib/carrying.mjs";
import { openAgePhrase } from "@/lib/loadState.mjs";
import { isSameDay, isSameWeek, relativeTime } from "@/lib/date";
import { useClock } from "@/lib/ClockProvider";

type Props = {
  items: Item[];
  hiddenCount?: number;
  filterBar?: React.ReactNode;
  /**
   * True when the caller has a live search or filter applied. The empty state
   * has to say something different when the board has rows and the FILTER has
   * none: "Empty board — add what you noticed" is a fact about the household,
   * and stating it after someone searched for a word is simply untrue.
   */
  filterActive?: boolean;
  /** Clear the caller's search and filter, offered beside the empty result. */
  onClearFilter?: () => void;
  /**
   * Finished rows are collapsed so a year of done items cannot bury the open
   * work. A filter that asks for exactly those rows has to win: without this,
   * "Done" would be a filter that always shows nothing.
   */
  expandDone?: boolean;
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  /** Optional, always skippable: who actually did the work. */
  onAttribute?: (id: string, scope: string | null) => void;
  /** Optional, self-declared only: take this on, or put it down. */
  onCarry?: (id: string, carrying: boolean) => void;
  /** Withdraw a capture that was not right. Self-only, open-only. */
  onRetract?: (id: string, retracted: boolean) => void;
  currentName: string;
  currentUserId?: string;
  partnerName?: string;
  mutatingItemIds?: ReadonlySet<string>;
};

/**
 * Group the board into the sections it is read in.
 *
 * The clock is passed in rather than read here. This is the same screen as
 * the weekly review, and the two used to keep separate clocks — the review
 * read one, this read another. Across a midnight or a week boundary they
 * could file the same capture under different sections and print different
 * verdicts about one household on one screen. One clock per screen means one
 * answer.
 */
function groupItems(items: Item[], now: Date) {
  const today: Item[] = [];
  const thisWeek: Item[] = [];
  const earlier: Item[] = [];

  for (const item of items) {
    const created = new Date(item.created_at);
    if (isSameDay(created, now)) {
      today.push(item);
    } else if (isSameWeek(created, now)) {
      thisWeek.push(item);
    } else {
      earlier.push(item);
    }
  }

  return { today, thisWeek, earlier };
}

/**
 * Who did the work, in the household's own words.
 *
 * Deliberately hidden until the item is done, and never required. It exists
 * so the product can eventually say something true about who is carrying
 * what; without it Noticed can only ever talk about who wrote a thing down,
 * which is a real limit and is stated as one elsewhere in the copy.
 *
 * Rendered as a single-row chip group rather than a dialog: one tap, no
 * modal, no required field, no deadline, nobody is given a job by it.
 */
function AttributionChips({
  item,
  onAttribute,
  disabled,
}: {
  item: Item;
  onAttribute: (id: string, scope: string | null) => void;
  disabled: boolean;
}) {
  const current = isResolutionScope(item.resolution_scope) ? item.resolution_scope : null;
  return (
    <div
      className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs"
      data-testid={`attribution-${item.id}`}
    >
      <span className="text-zinc-400 dark:text-zinc-500">Who did it?</span>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Who actually did this?">
        {RESOLUTION_SCOPES.map((scope) => {
          const selected = current === scope;
          return (
            <button
              key={scope}
              type="button"
              disabled={disabled}
              aria-pressed={selected}
              onClick={() => onAttribute(item.id, selected ? null : scope)}
              className={`min-h-11 rounded-full border px-2.5 py-1 font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-50 dark:focus-visible:outline-zinc-100 ${
                selected
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                  : "border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              {SCOPE_LABELS[scope]}
            </button>
          );
        })}
      </div>
      {current === null && (
        <span className="text-zinc-400 dark:text-zinc-500">optional</span>
      )}
    </div>
  );
}

/**
 * Take this on, or put it back down.
 *
 * The one forward-looking "who is on it" control in the product, and it is
 * deliberately the narrowest possible shape:
 *
 *   * It is offered only on an OPEN item — there is nothing to take on that
 *     is already done.
 *   * It acts on the signed-in member only. There is no way from this control,
 *     or from the endpoint behind it, to hand something to anyone else. That
 *     absence is what keeps this from becoming a rota.
 *   * It is one tap in and one tap out. Nobody is notified, nagged, or
 *     tracked for having not taken something on.
 *
 * When the partner is carrying something, the row says so as a plain fact —
 * they put themselves there — and the button is simply not offered, because
 * this viewer cannot change it.
 */
function CarryButton({
  item,
  onCarry,
  currentUserId,
  partnerName,
  disabled,
}: {
  item: Item;
  onCarry: (id: string, carrying: boolean) => void;
  currentUserId?: string;
  partnerName?: string;
  disabled: boolean;
}) {
  const self = describeCarry(item, { userId: currentUserId, partnerName });
  // Partner's carry, OR the viewer's own STANDING carry. Both show the sentence
  // and no control, for one reason: the toggle writes `carried_by_user_id` on
  // this row, which is a different fact from "you have got this recurring job".
  // Offering it here would let a row claim be flipped while the label talks
  // about something else entirely.
  if (self.carrying && (!self.self || self.standing)) {
    // The partner put themselves on this. State the fact; offer no control.
    return (
      <p
        className="text-xs text-zinc-500 dark:text-zinc-400"
        data-testid={`carried-${item.id}`}
      >
        {self.label}
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid={`carry-${item.id}`}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={self.self}
        onClick={() => onCarry(item.id, !self.self)}
        className={`min-h-11 rounded-full border px-2.5 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-50 dark:focus-visible:outline-zinc-100 ${
          self.self
            ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
            : "border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
        }`}
      >
        {self.self ? "You have this" : "I have got this"}
      </button>
      {!self.self && (
        <span className="text-zinc-400 dark:text-zinc-500">
          only you can say this
        </span>
      )}
    </div>
  );
}

function ItemRow({
  item,
  onResolve,
  onReopen,
  onAttribute,
  onCarry,
  onRetract,
  currentName,
  currentUserId,
  partnerName,
  saving,
}: {
  item: Item;
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  onAttribute: (id: string, scope: string | null) => void;
  onCarry: ((id: string, carrying: boolean) => void) | undefined;
  onRetract: ((id: string, retracted: boolean) => void) | undefined;
  currentName: string;
  currentUserId?: string;
  partnerName?: string;
  saving: boolean;
}) {
  // The screen's clock, not a fresh one. The row's age and the review's
  // account of the same capture have to be measured against the same moment,
  // or the board and the review can disagree on one screen.
  const now = useClock();
  const pending = Boolean(item.pending);
  const resolved = item.resolved && !pending;
  // A withdrawn capture stays visible to the person who withdrew it, because a
  // retraction has to be undoable by the same person. It reads as withdrawn
  // rather than as work, and it is excluded from every derived surface.
  const retracted = Boolean(item.retracted_at);
  const scope = isResolutionScope(item.resolution_scope) ? item.resolution_scope : null;
  // Two different marks, and neither of them claims who did the work:
  // capturing means "this exists"; marking done means "this is dealt with".
  // Who actually did it is a separate, optional answer.
  const stateLabel = pending
    ? "Not saved yet"
    : retracted
      ? "Withdrawn \u2014 put it back first"
      : saving
        ? "Saving change"
        : resolved
          ? "Marked done \u2014 mark as not done"
          : "Mark as done";

  const whoText = (() => {
    // A withdrawn capture is not open load: the capturer said it should not
    // have existed. "this exists" and an open age would contradict the
    // withdrawn pill on the same row.
    if (retracted) return "";
    if (!resolved) return "this exists \u00b7 ";
    if (scope === "together") return "done by both of you \u00b7 ";
    if (scope === "unsure") return "done by someone, not recorded \u00b7 ";
    if (scope === "me") return "done by you \u00b7 ";
    if (scope === "partner") {
      const marker = item.resolved_by;
      return `done by ${marker && marker !== currentName ? marker : "your partner"} \u00b7 `;
    }
    // No attribution: say only that it was marked done, and by whom, which is
    // the fact the record actually holds.
    return item.resolved_by
      ? `${item.resolved_by === currentName ? "you" : item.resolved_by} marked it done \u00b7 `
      : "marked done \u00b7 ";
  })();

  // "since this week" is already implied by the section heading above, so it
  // is not repeated on the row.
  const openAge =
    !resolved && !pending && !retracted ? openAgePhrase(item, now) : null;
  const ageSuffix = openAge && openAge !== "since this week" ? openAge : null;

  return (
    <li
      className={`flex items-start gap-3 rounded-lg border p-3 ${
        pending
          ? "border-dashed border-amber-400 dark:border-amber-600"
          : retracted
            ? "border-zinc-200 bg-zinc-50 opacity-70 dark:border-zinc-800 dark:bg-zinc-950/40"
            : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      {/* The most-used control on the board, and it was a 32px circle. On a
          phone that is a mis-tap away from marking something done that is not,
          and it is the one control every capture passes through. The visible
          circle stays exactly 32px so the row keeps its density — the tappable
          area around it is 44px, the same standard the capture box already
          meets. The negative margins put the circle back on the text's
          baseline, so nothing on the row shifts. */}
      <button
        type="button"
        onClick={() =>
          !pending && !retracted && (item.resolved ? onReopen(item.id) : onResolve(item.id))
        }
        disabled={pending || saving || retracted}
        aria-label={stateLabel}
        aria-pressed={resolved}
        aria-busy={saving}
        className="-mt-1 -ml-1.5 -mr-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100"
      >
        <span
          aria-hidden="true"
          className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
            resolved ? "bg-zinc-900 dark:bg-zinc-100" : "border-2 border-zinc-300 dark:border-zinc-700"
          }`}
        >
          <span
            className={`block h-5 w-5 rounded-full border-2 ${
              resolved ? "border-white dark:border-black" : ""
            }`}
          />
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <p
          className={`text-sm ${
            resolved || retracted ? "text-zinc-500 line-through dark:text-zinc-400" : ""
          }`}
        >
          {item.text}
          {/* The margin spaces these on screen; nothing spaced them in the
              text, so a row read and copied as "Bins go out on
              Tuesdaysaving…". The space is for the text. */}
          {pending && (
            <>
              {" "}
              <span className="ml-2 align-middle text-xs font-medium text-amber-700 dark:text-amber-400">
                saving…
              </span>
            </>
          )}
          {retracted && (
            <>
              {" "}
              <span className="ml-2 align-middle text-xs font-medium text-zinc-500 dark:text-zinc-400">
                withdrawn
              </span>
            </>
          )}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: item.noticed_by_color }}
            aria-hidden="true"
          />
          {item.noticed_by === currentName ? "You" : item.noticed_by} noticed · {whoText}
          {relativeTime(item.created_at, now)}
          {ageSuffix && (
            <>
              {" "}
              <span className="text-zinc-400 dark:text-zinc-500">· open {ageSuffix}</span>
            </>
          )}
          {saving && (
            <>
              {" "}
              <span className="font-medium text-zinc-700 dark:text-zinc-300">· saving…</span>
            </>
          )}
        </p>
        {resolved && onAttribute && (
          <AttributionChips item={item} onAttribute={onAttribute} disabled={saving} />
        )}
        {/* The row's own actions, on one line rather than stacked.

            Retracting is offered only on your own still-open capture. The
            server enforces the same rule, so this is presentation, not the
            guarantee — a hidden control here is not what keeps the partner's
            record safe from being quietly altered.

            It was a 16px text link, and it is the one control on this row
            whose mis-tap takes something away rather than adding it: a
            withdrawn capture disappears from every derived surface until
            somebody puts it back. It now meets the same 44px as the rest of
            the board, and sits beside the carry control rather than below it,
            so making it reachable did not cost the row any height. */}
        {!resolved &&
          !pending &&
          ((onCarry && !retracted) || (onRetract && item.created_by === currentUserId)) && (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
              {onCarry && !retracted && (
                <CarryButton
                  item={item}
                  onCarry={onCarry}
                  currentUserId={currentUserId}
                  partnerName={partnerName}
                  disabled={saving}
                />
              )}
              {onRetract && item.created_by === currentUserId && (
                <button
                  type="button"
                  onClick={() => onRetract(item.id, !item.retracted_at)}
                  disabled={saving}
                  className="min-h-11 px-1 text-xs text-zinc-400 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 disabled:opacity-50 dark:text-zinc-500 dark:focus-visible:outline-zinc-100"
                >
                  {item.retracted_at ? "Put this back" : "That wasn't right"}
                </button>
              )}
            </div>
          )}
      </div>
    </li>
  );
}

export default function ItemsFeed({
  items,
  hiddenCount = 0,
  filterBar = null,
  filterActive = false,
  onClearFilter,
  expandDone = false,
  onResolve,
  onReopen,
  onAttribute,
  onCarry,
  onRetract,
  currentName,
  currentUserId,
  partnerName,
  mutatingItemIds = new Set<string>(),
}: Props) {
  // Declared before the empty-state return below, deliberately. Hooks must run
  // in the same order on every render of a component instance, and this one
  // returns early when the board is empty — a board that gains its first row
  // would otherwise render with one more hook than the previous render and
  // React would unmount the tree rather than show it.
  const [showDone, setShowDone] = useState(false);
  // The screen's clock, read here so the sections below are filed by the same
  // moment the review reads. Declared before the early return for the same
  // reason as the state above: hook order must not change between renders.
  const now = useClock();
  // Rows this viewer just marked done, in this session.
  //
  // Collapsing finished rows is right for accumulated history — a household
  // that has reviewed for a year has hundreds, and they push open work down the
  // page. But the row you have JUST finished is not history: it is the immediate
  // result of the thing you clicked. Vanishing the moment it resolves gives no
  // confirmation, hides the "who did it?" chips that only render on a resolved
  // row, and makes reaching "mark as not done" require a click through a toggle
  // first. So these stay until the session ends or the page is reloaded.
  const [justResolved, setJustResolved] = useState<ReadonlySet<string>>(() => new Set());

  const handleResolve = (id: string) => {
    setJustResolved((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    onResolve(id);
  };
  const hiddenNotice = hiddenCount > 0 ? (
    <div className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50/60 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100">
      {/* Phrase kept on one line: it is asserted as a literal in the
          application suite, and it reads better unbroken anyway. */}
      {hiddenCount} {hiddenCount === 1 ? "item is" : "items are"} tucked behind this week&apos;s memory check. Open the weekly review below to see the record.
    </div>
  ) : null;

  if (items.length === 0 && hiddenCount === 0) {
    return (
      <section aria-label="Inbox" className="flex w-full flex-col gap-2">
        <h2 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
          Inbox
        </h2>
        {filterBar}
        {/* Two genuinely different situations that look identical from inside
            this component: nothing has ever been captured, versus nothing
            matches what the search or the filter asked for. The second must
            not tell the household its board is empty — it isn't — so it says
            what happened and offers the way back. The way back is named for
            what it does, because the cause is often not a search: filtering
            by "someone on it" and finding nobody leaves an empty board with
            no search in it, and telling that person to "clear the search"
            describes something they never did. */}
        {filterActive ? (
          <p className="w-full rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
            Nothing on the board matches that.
            {onClearFilter && (
              <>
                {" "}
                <button
                  type="button"
                  onClick={onClearFilter}
                  className="font-medium text-zinc-700 underline underline-offset-2 dark:text-zinc-200"
                >
                  Show everything
                </button>
                .
              </>
            )}
          </p>
        ) : (
          <p className="w-full rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
            Empty board — add what you noticed this week.
          </p>
        )}
        {!filterActive && (
          <>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Anything you noticed that would otherwise rattle around in one
              person&apos;s head belongs here — “School form needs signing”,
              “We&apos;re nearly out of washing tablets”. Not jobs for anyone,
              just things both of you can see.
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              The board is just the inbox — the weekly review is the product.
            </p>
          </>
        )}
      </section>
    );
  }

  const { today, thisWeek, earlier } = groupItems(items, now);
  // Finished rows accumulate: a household that reviews for a year has hundreds
  // of them, and they push the open work down the page. Collapse resolved rows
  // per section behind one toggle — open stays visible, finished stays one tap
  // away, and the count is honest about what is hidden. `showDone` itself is
  // declared above the empty-state return; see the note there.
  const doneExpanded = showDone || expandDone;
  // NOTE: an open count on the board was tried and removed. It read well in
  // isolation, but the weekly review already opens with the same sentence —
  // "1 thing is still open. None of them has anyone on it yet." — so the board
  // was saying half of it, with the second half hidden behind the ritual. Two
  // panels stating the same fact in two different lengths is the kind of drift
  // this codebase is built to avoid. The rows themselves already carry the
  // open/closed state and the age.
  const sections: [string, Item[]][] = [
    ["Today", today],
    ["This week", thisWeek],
    ["Earlier", earlier],
  ];

  return (
    <section aria-label="Inbox" className="flex w-full flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
          Inbox
        </h2>
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          The board is just the inbox — the weekly review is the product.
        </p>
      </div>
      {filterBar}
      {hiddenNotice}
      {(() => {
        // Counts what is actually hidden, so a row shown because it was just
        // finished does not get advertised inside a toggle that will not reveal
        // anything new.
        const doneTotal = items.filter(
          (item) => item.resolved && !justResolved.has(item.id),
        ).length;
        if (doneTotal === 0 || doneExpanded) return null;
        return (
          <button
            type="button"
            onClick={() => setShowDone(true)}
            className="self-start text-xs font-medium text-zinc-600 underline underline-offset-2 dark:text-zinc-300"
          >
            Show {doneTotal} finished {doneTotal === 1 ? "row" : "rows"}
          </button>
        );
      })()}
      <div className="flex w-full flex-col gap-6">
      {sections
        .filter(([, list]) => list.length > 0)
        .map(([label, list]) => {
          // Open rows, plus anything just finished in this session — see the
          // note on `justResolved`.
          const visible = doneExpanded
            ? list
            : list.filter((item) => !item.resolved || justResolved.has(item.id));
          if (visible.length === 0) return null;
          return (
          <div key={label} className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              {label}
            </h3>
            <ul className="flex flex-col gap-2">
              {visible.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onResolve={handleResolve}
                  onReopen={onReopen}
                  onAttribute={onAttribute ?? (() => {})}
                  onCarry={onCarry}
                  onRetract={onRetract}
                  currentName={currentName}
                  currentUserId={currentUserId}
                  partnerName={partnerName}
                  saving={mutatingItemIds.has(item.id)}
                />
              ))}
            </ul>
          </div>
          );
        })}
      </div>
      {showDone && !expandDone && (
        <button
          type="button"
          onClick={() => setShowDone(false)}
          className="self-start text-xs font-medium text-zinc-600 underline underline-offset-2 dark:text-zinc-300"
        >
          Hide finished rows
        </button>
      )}
    </section>
  );
}
