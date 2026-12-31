import test from "node:test";
import assert from "node:assert/strict";
import { runShipCheck } from "../scripts/ship-check.mjs";

test("the ship checklist passes: every component is mounted, no light-only surface, AA tokens", () => {
  const { failures } = runShipCheck();
  assert.deepEqual(failures, []);
});
