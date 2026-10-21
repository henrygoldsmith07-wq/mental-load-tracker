"use client";

import { useEffect, useRef, useState } from "react";

export type Announcement = { text: string; seq: number };

type Props = {
  /**
   * What to say. `null` says nothing. The `seq` is what makes the same
   * message twice in a row announceable — a live region only speaks when its
   * content changes, so two identical announcements are indistinguishable
   * from one unless something else is different.
   */
  announcement: Announcement | null;
};

/**
 * One polite live region for the board.
 *
 * A screen-reader user pressing "Log it" or "Mark as done" previously got
 * silence: the row changed, and the only evidence was drawn. Everything the
 * board answers — a capture, a resolution — is announced here, in words, so
 * the answer is heard as well as seen.
 *
 * The region is emptied before the new message is put in it, and the two
 * happen in separate commits, because a region whose content is replaced
 * atomically with identical text is silent. Hence the short timer: it is the
 * gap that lets the empty land first.
 */
export default function LiveAnnouncer({ announcement }: Props) {
  const [spoken, setSpoken] = useState("");
  const emptyTimer = useRef<number | null>(null);
  const fillTimer = useRef<number | null>(null);

  const text = announcement?.text ?? "";
  const seq = announcement?.seq ?? 0;

  useEffect(() => {
    if (seq === 0) return;
    if (emptyTimer.current !== null) window.clearTimeout(emptyTimer.current);
    if (fillTimer.current !== null) window.clearTimeout(fillTimer.current);

    // The region is emptied and refilled in two separate turns, because a
    // live region only speaks when its content changes: replacing the words
    // with the same words in one commit is silence, which is exactly what
    // capturing the same thing twice would otherwise do.
    emptyTimer.current = window.setTimeout(() => {
      setSpoken("");
      fillTimer.current = window.setTimeout(() => {
        setSpoken(text);
        fillTimer.current = null;
      }, 30);
    }, 0);

    return () => {
      if (emptyTimer.current !== null) {
        window.clearTimeout(emptyTimer.current);
        emptyTimer.current = null;
      }
      if (fillTimer.current !== null) {
        window.clearTimeout(fillTimer.current);
        fillTimer.current = null;
      }
    };
  }, [seq, text]);

  return (
    <p role="status" aria-live="polite" className="sr-only" data-testid="board-announcer">
      {spoken}
    </p>
  );
}
