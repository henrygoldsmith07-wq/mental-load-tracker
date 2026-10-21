import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative) => fs.readFile(path.join(root, relative), "utf8");

/**
 * The board answers two questions a screen-reader user cannot see answered:
 * "did my capture go in?" and "did marking that as done take?".
 *
 * Both used to be answered by drawing only — a row appeared, a row changed —
 * which is to say, by nothing at all for anybody who cannot see the screen.
 */
test("the board has one live region that speaks the answer", async () => {
  const announcer = await source("src/components/LiveAnnouncer.tsx");

  assert.match(announcer, /role="status"/, "the live region must be a status region");
  assert.match(
    announcer,
    /aria-live="polite"/,
    "the live region must be polite, so it does not interrupt whatever is being read",
  );
  assert.match(
    announcer,
    /className="sr-only"/,
    "the live region must be for screen readers, not drawn on the board",
  );
});

test("a capture is announced in words, not just drawn", async () => {
  const board = await source("src/components/Board.tsx");
  const captureBar = await source("src/components/CaptureBar.tsx");

  assert.match(board, /<LiveAnnouncer/, "the board must render the live region");
  assert.match(board, /Captured: /, "the board must say what was captured");
  assert.match(
    captureBar,
    /onCaptured/,
    "the capture box must report what it captured so the board can say it",
  );
});

test("a resolution is announced in words, not just drawn", async () => {
  const board = await source("src/components/Board.tsx");

  assert.match(board, /Marked done: /, "the board must say what was marked done");
  assert.match(
    board,
    /Marked as not done: /,
    "the board must say what was reopened",
  );
});

test("an announcement is only made once the server has taken it", async () => {
  const board = await source("src/components/Board.tsx");
  const items = await source("src/lib/items.ts");

  // Announcing the intention rather than the outcome is the failure mode:
  // "Marked done" spoken over a mark that never took.
  assert.match(
    board,
    /if \(!\(await resolveItem\(id\)\)\) return;/,
    "the board must wait for the write before announcing it",
  );
  assert.match(
    items,
    /let saved = false;/,
    "the write must report whether it took",
  );
  assert.match(items, /return saved;/, "the write must report whether it took");
});

test("the same announcement twice in a row is still announced", async () => {
  const announcer = await source("src/components/LiveAnnouncer.tsx");

  // A live region only speaks when its content changes, so a repeated
  // message needs a sequence number to be told apart from the first one.
  assert.match(announcer, /seq/, "the announcement must carry a sequence");
  assert.match(
    announcer,
    /setSpoken\(""\)/,
    "the region must be emptied before the same words are put back in it",
  );
});
