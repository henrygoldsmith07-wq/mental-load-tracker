"use client";

import { useState } from "react";
import type { Item } from "@/lib/types";
import { isSameDay, isSameWeek, relativeTime } from "@/lib/date";
import { inferCategory } from "@/lib/categories.mjs";

type Props = {
  items: Item[];
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  currentName: string;
  currentUserId?: string | null;
  onSaveEdit?: (id: string, text: string) => Promise<void>;
};

function groupItems(items: Item[]) {
  const now = new Date();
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

function ItemRow({
  item,
  onResolve,
  onReopen,
  currentName,
  currentUserId,
  onSaveEdit,
}: {
  item: Item;
  onResolve: (id: string) => void;
  onReopen: (id: string) => void;
  currentName: string;
  currentUserId?: string | null;
  onSaveEdit?: (id: string, text: string) => Promise<void>;
}) {
  const pending = Boolean(item.pending);
  const resolved = item.resolved && !pending;
  const category = inferCategory(item.text);
  const stateLabel = pending
    ? "Not saved yet"
    : resolved
      ? "Mark as not done"
      : "Mark as done";

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Only the capture's creator can reword it; the server enforces the same
  // rule through the UPDATE policy and the integrity trigger.
  const canEdit = Boolean(
    !pending &&
      onSaveEdit &&
      item.created_by &&
      item.created_by === currentUserId,
  );

  async function saveEdit() {
    if (!onSaveEdit || saving) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === item.text) {
      setEditing(false);
      return;
    }
    setSaving(true);
    setEditError(null);
    try {
      await onSaveEdit(item.id, trimmed);
      setEditing(false);
    } catch (error) {
      setEditError(
        error instanceof Error ? error.message : "Could not save the edit.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <li
      className={`flex items-start gap-3 rounded-lg border p-3 ${
        pending
          ? "border-dashed border-amber-400 dark:border-amber-600"
          : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      <button
        type="button"
        onClick={() => !pending && (item.resolved ? onReopen(item.id) : onResolve(item.id))}
        disabled={pending}
        aria-label={stateLabel}
        aria-pressed={resolved}
        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100 ${
          resolved
            ? "bg-zinc-900 dark:bg-zinc-100"
            : "border-2 border-zinc-300 dark:border-zinc-700"
        }`}
      >
        <span
          aria-hidden="true"
          className={`block h-5 w-5 rounded-full border-2 ${
            resolved ? "border-white dark:border-black" : ""
          }`}
        />
      </button>
      <div className="flex-1">
        {editing ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveEdit();
            }}
            className="flex flex-col gap-1.5 sm:flex-row sm:items-center"
          >
            <input
              autoFocus
              value={draft}
              maxLength={280}
              aria-label="Edit capture"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.stopPropagation();
                  setEditing(false);
                  setDraft(item.text);
                  setEditError(null);
                }
              }}
              className="min-w-0 flex-1 rounded-md border border-zinc-400 bg-white px-2 py-1.5 text-sm focus-visible:border-zinc-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-600 dark:border-zinc-600 dark:bg-zinc-950"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving || !draft.trim()}
                className="min-h-9 rounded-md bg-zinc-900 px-3 text-xs font-semibold text-white transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setDraft(item.text);
                  setEditError(null);
                }}
                className="min-h-9 rounded-md border border-zinc-300 px-3 text-xs font-medium transition hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-900"
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <p
            className={`text-sm ${
              resolved ? "text-zinc-500 line-through dark:text-zinc-400" : ""
            }`}
          >
            {item.text}
            {pending && (
              <span className="ml-2 align-middle text-xs font-medium text-amber-700 dark:text-amber-400">
                saving…
              </span>
            )}
          </p>
        )}
        {editError && (
          <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-400">
            {editError}
          </p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          {category && (
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
              {category.label}
            </span>
          )}
          <span
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: item.noticed_by_color }}
            aria-hidden="true"
          />
          {item.noticed_by === currentName ? "You" : item.noticed_by} noticed &middot;{" "}
          {relativeTime(item.created_at)}
          {resolved && item.resolved_by && (
            <>
              {" "}
              &middot; {item.resolved_by === currentName ? "you" : item.resolved_by} resolved it
            </>
          )}
          {canEdit && !editing && (
            <button
              type="button"
              onClick={() => {
                setDraft(item.text);
                setEditError(null);
                setEditing(true);
              }}
              className="ml-auto shrink-0 underline underline-offset-2 hover:text-zinc-700 dark:hover:text-zinc-300"
              aria-label={`Edit your capture: ${item.text}`}
            >
              Edit
            </button>
          )}
        </p>
      </div>
    </li>
  );
}

export default function ItemsFeed({
  items,
  onResolve,
  onReopen,
  currentName,
  currentUserId = null,
  onSaveEdit = undefined,
}: Props) {
  const [query, setQuery] = useState("");

  if (items.length === 0) {
    return (
      <p className="w-full rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
        Nothing noticed yet — log the first thing you&apos;re holding in your head.
      </p>
    );
  }

  const needle = query.trim().toLowerCase();
  const visibleItems = needle
    ? items.filter((item) =>
        item.text.toLowerCase().includes(needle),
      )
    : items;

  const { today, thisWeek, earlier } = groupItems(visibleItems);
  const sections: [string, Item[]][] = [
    ["Today", today],
    ["This week", thisWeek],
    ["Earlier", earlier],
  ];

  return (
    <div className="flex w-full flex-col gap-6">
      {items.length > 3 && (
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search captures…"
          aria-label="Search captures"
          className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus-visible:border-zinc-500 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-zinc-500 dark:border-zinc-700 dark:bg-zinc-950"
        />
      )}

      {visibleItems.length === 0 ? (
        <p className="w-full rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">
          Nothing matches “{query.trim()}”.
        </p>
      ) : (
        sections
          .filter(([, list]) => list.length > 0)
          .map(([label, list]) => (
            <div key={label} className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                {label}
              </h3>
              <ul className="flex flex-col gap-2">
                {list.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    onResolve={onResolve}
                    onReopen={onReopen}
                    currentName={currentName}
                    currentUserId={currentUserId}
                    onSaveEdit={onSaveEdit}
                  />
                ))}
              </ul>
            </div>
          ))
      )}
    </div>
  );
}
