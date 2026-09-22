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
  assert.match(items, /savePendingWrites\(storage, storageKey, next\)/);
  assert.match(items, /loadPendingWrites\(storage, storageKey\)/);
  assert.match(items, /window\.setInterval\(sync, POLL_INTERVAL_MS\)/);
  assert.match(items, /if \(pendingRef\.current\.length\) void flushPendingWrites\(\)/);
  assert.match(items, /flushingRef/);
});


test("queue overflow preserves the oldest unsynced captures and reports limited durability", async () => {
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
  assert.equal(restored[0].nonce, "nonce-0");
  assert.equal(restored.at(-1).nonce, `nonce-${MAX_PENDING_WRITES - 1}`);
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
