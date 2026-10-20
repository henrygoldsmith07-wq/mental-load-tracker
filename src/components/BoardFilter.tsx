"use client";

import {
  BOARD_FILTERS,
  filterBoardItems,
  isBoardFilterActive,
} from "@/lib/boardFilter.mjs";

export type BoardFilter = "all" | "open" | "done" | "mine" | "carried";

export { BOARD_FILTERS, filterBoardItems, isBoardFilterActive };

export default function BoardFilterBar({
  query,
  onQueryChange,
  filter,
  onFilterChange,
  resultCount,
  onClear,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  filter: BoardFilter;
  onFilterChange: (value: BoardFilter) => void;
  resultCount: number;
  onClear?: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="sr-only">Search captures</span>
        <input
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search captures…"
          aria-label="Search captures"
          className="min-h-11 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          maxLength={120}
        />
      </label>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter captures">
        {BOARD_FILTERS.map(({ id, label }) => {
          const selected = filter === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onFilterChange(id)}
              aria-pressed={selected}
              // Colour is the only signal on an unpressed chip otherwise, and
              // the selected state is the one thing on this bar that matters,
              // so it is carried by weight and fill as well as hue.
              className={`min-h-11 rounded-full border px-2.5 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${
                selected
                  ? "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900"
                  : "border-zinc-300 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
      {isBoardFilterActive(query, filter) && (
        <div className="flex items-center gap-2">
          <p role="status" className="text-xs text-zinc-500 dark:text-zinc-400">
            {resultCount === 0 ? "Nothing matches." : `${resultCount} match${resultCount === 1 ? "" : "es"}.`}
          </p>
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              className="min-h-11 px-2 -mx-2 text-xs font-medium text-zinc-700 underline underline-offset-2 dark:text-zinc-200"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
}

