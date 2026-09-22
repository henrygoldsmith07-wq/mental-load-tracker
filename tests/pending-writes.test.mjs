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

  assert.match(items, /savePendingWrites\(window\.localStorage/);
  assert.match(items, /loadPendingWrites\(window\.localStorage/);
  assert.match(items, /window\.setInterval\(sync, POLL_INTERVAL_MS\)/);
  assert.match(items, /if \(pendingRef\.current\.length\) void flushPendingWrites\(\)/);
  assert.match(items, /flushingRef/);
});
