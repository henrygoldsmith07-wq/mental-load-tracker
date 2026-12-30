import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function source(relativePath) {
  return fs.readFile(path.join(appRoot, relativePath), "utf8");
}

test("the board carries one anchor with a big numeral", async () => {
  const [board, headline, css] = await Promise.all([
    source("src/components/Board.tsx"),
    source("src/components/BoardHeadline.tsx"),
    source("src/app/globals.css"),
  ]);
  assert.match(board, /<BoardHeadline items=\{confirmedItems\} \/>/);
  assert.match(headline, /className="anchor-card"/);
  assert.match(headline, /className="anchor-numeral"/);
  assert.match(css, /\.anchor-numeral\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /\.anchor-card\s*\{[^}]*box-shadow:\s*var\(--shadow-md\)/);
});
