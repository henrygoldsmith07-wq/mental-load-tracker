"use client";

import { useId, useState, type ReactNode } from "react";

type Props = {
  /** Short, plain summary. Should read as a noun, not as a question. */
  title: string;
  /** One line explaining what lives inside, shown when collapsed. */
  hint?: string;
  children: ReactNode;
  defaultOpen?: boolean;
};

/**
 * A single disclosure, used for everything secondary on the board.
 *
 * Deliberately one control rather than a tab set or an accordion: the board's
 * problem was that administration, research consent and insight panels all sat
 * open at the same visual weight as the thing the product is for. Folding them
 * away restores that hierarchy without hiding anything permanently — the
 * button is always there and says what it will reveal.
 *
 * Accessibility notes that are easy to get wrong:
 *  - aria-expanded belongs on the BUTTON, not the wrapper.
 *  - aria-controls points at the panel id, and useId keeps it unique when two
 *    disclosures appear on the same page.
 *  - the panel stays in the DOM while collapsed, so focus and in-page links
 *    behave predictably, and state inside it is not silently destroyed.
 */
export default function Disclosure({
  title,
  hint,
  children,
  defaultOpen = false,
}: Props) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  return (
    <section className="flex w-full flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen((previous) => !previous)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-1 py-2 text-left text-sm font-medium text-zinc-600 transition hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 dark:focus-visible:outline-zinc-100"
      >
        <span className="flex flex-col gap-0.5">
          <span>{title}</span>
          {hint ? (
            <span className="text-xs font-normal text-zinc-500 dark:text-zinc-500">
              {hint}
            </span>
          ) : null}
        </span>
        <span
          aria-hidden="true"
          className={"shrink-0 text-xs transition-transform " + (open ? "rotate-180" : "")}
        >
          ▾
        </span>
      </button>
      <div id={panelId} hidden={!open} className="flex flex-col gap-3">
        {children}
      </div>
    </section>
  );
}
