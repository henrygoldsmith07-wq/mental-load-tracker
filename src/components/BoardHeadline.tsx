"use client";

import type { Item } from "@/lib/types";

/**
 * The board's one visual anchor.
 *
 * The design bar asks for one strong anchor and big numerals per screen. On
 * the board that is the count of what is still open between the two of you,
 * read from the same confirmed items the feed renders below, so the number
 * and the list can never disagree.
 */
export default function BoardHeadline({ items }: { items: Item[] }) {
  const open = items.reduce((count, item) => (item.resolved ? count : count + 1), 0);
  const done = items.length - open;
  return (
    <section aria-label="Open captures" className="anchor-card">
      <p className="anchor-numeral">{open}</p>
      <span className="anchor-label">
        {open === 1 ? "still open" : "still open"}
        {done > 0 && <span className="anchor-done">{done} done</span>}
      </span>
    </section>
  );
}
