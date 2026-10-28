import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function source(relativePath) {
  return fs.readFile(path.join(appRoot, relativePath), "utf8");
}

test("item resolution has a single-flight saving state", async () => {
  const [items, feed] = await Promise.all([
    source("src/lib/items.ts"),
    source("src/components/ItemsFeed.tsx"),
  ]);

  assert.match(items, /mutatingRef\.current\.has\(id\)/);
  assert.match(items, /mutatingRef\.current\.add\(id\)/);
  assert.match(items, /mutatingRef\.current\.delete\(id\)/);
  assert.match(feed, /disabled=\{pending \|\| saving\}/);
  assert.match(feed, /aria-busy=\{saving\}/);
  assert.match(feed, /Saving change/);
});

test("a confirmed resolution updates immediately and failures remain visible", async () => {
  const [items, board] = await Promise.all([
    source("src/lib/items.ts"),
    source("src/components/Board.tsx"),
  ]);

  assert.match(items, /const updated = await api<Item>/);
  assert.match(items, /item\.id === id \? updated : item/);
  assert.match(items, /setActionError\(typed\.message\)/);
  assert.match(items, /void refresh\(\)/);
  assert.match(board, /That change was not confirmed/);
  assert.match(board, /mutatingItemIds=\{mutatingItemIds\}/);
});

test("responsibility carry failures are surfaced on the board", async () => {
  const board = await source("src/components/Board.tsx");

  assert.match(board, /actionError: responsibilityActionError/);
  assert.match(board, /\{responsibilityActionError && \(/);
  assert.match(board, /That responsibility change was not saved/);
});
