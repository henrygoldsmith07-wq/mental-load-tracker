import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadPendingWrites,
  pendingWritesKey,
  savePendingWrites,
} from "../src/lib/pendingWrites.mjs";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("offline captures survive reloads and corrupt queues fail closed", () => {
  const values = new Map();
  const storage = {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
    removeItem(key) {
      values.delete(key);
    },
  };

  const key = pendingWritesKey("user/a", "household b");
  const pending = [{
    nonce: "nonce-1",
    text: "School form needs signing",
    createdAt: new Date().toISOString(),
    noticedBy: "Alex",
    color: "#6366f1",
  }];

  assert.equal(savePendingWrites(storage, key, pending), true);
  assert.deepEqual(loadPendingWrites(storage, key), pending);
  assert.match(key, /^noticed\.pending-writes\.v1:/);

  storage.setItem(key, "{not-json");
  assert.deepEqual(loadPendingWrites(storage, key), []);
  assert.equal(storage.getItem(key), null);
});

test("offline capture recovery retries without a network transition", async () => {
  const items = await fs.readFile(path.join(appRoot, "src/lib/items.ts"), "utf8");

  assert.match(items, /const storage = browserStorage\(\)/);
  assert.match(items, /savePendingWrites\(storage, storageKey, bounded\)/);
  assert.match(items, /loadPendingWrites\(storage, storageKey\)/);
  // In-memory and durable queues share one cap: a long offline session must
  // not show unsaved rows that localStorage never held.
  assert.match(items, /next\.slice\(-MAX_PENDING_WRITES\)/);
  assert.match(items, /RESPONSIVE_POLL_MS/);
  assert.match(items, /setTimeout\(tick/);
  assert.match(items, /if \(pendingRef\.current\.length\) void flushPendingWrites\(\)/);
  assert.match(items, /flushingRef/);
});


test("queue overflow preserves the newest unsynced captures and reports limited durability", async () => {
  const {
    MAX_PENDING_WRITES,
    loadPendingWrites,
    savePendingWrites,
  } = await import("../src/lib/pendingWrites.mjs");

  const values = new Map();
  const storage = {
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
    removeItem(key) {
      values.delete(key);
    },
  };
  const key = "overflow";
  const entries = Array.from({ length: MAX_PENDING_WRITES + 1 }, (_, index) => ({
    nonce: `nonce-${index}`,
    text: `capture ${index}`,
    createdAt: new Date(1_700_000_000_000 + index).toISOString(),
    noticedBy: "Alex",
    color: "#6366f1",
  }));

  assert.equal(savePendingWrites(storage, key, entries), false);
  const restored = loadPendingWrites(storage, key);
  assert.equal(restored.length, MAX_PENDING_WRITES);
  // Keeps the NEWEST, and does so in capture order. The cap previously kept
  // the oldest, which threw away precisely the capture still in the person's
  // head — the one most likely to be lost for good if it is dropped — while
  // preserving a week-old entry nobody would remember omitting. Order within
  // the survivors is unchanged, so the flush loop still drains oldest-first.
  assert.equal(restored[0].nonce, "nonce-1");
  assert.equal(restored.at(-1).nonce, `nonce-${MAX_PENDING_WRITES}`);
});

test("storage rejection is reported instead of pretending the queue is durable", async () => {
  const { savePendingWrites } = await import("../src/lib/pendingWrites.mjs");
  const storage = {
    getItem() {
      return null;
    },
    setItem() {
      throw new Error("quota exceeded");
    },
    removeItem() {},
  };

  assert.equal(
    savePendingWrites(storage, "blocked", [{
      nonce: "n",
      text: "unsynced",
      createdAt: new Date().toISOString(),
      noticedBy: "Alex",
      color: "#6366f1",
    }]),
    false,
  );
});
