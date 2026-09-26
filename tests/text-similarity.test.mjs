import test from "node:test";
import assert from "node:assert/strict";
import {
  clusterByTopic,
  topicSimilarity,
  topicTokens,
} from "../src/lib/textSimilarity.mjs";
import {
  memorySimilarity,
  memoryTokens,
} from "../src/lib/memory.ts";

test("memory and forecast text matching share one canonical implementation", () => {
  assert.deepEqual(memoryTokens("Check school requirements"), topicTokens("Check school requirements"));
  assert.equal(
    memorySimilarity("School requirements", "Check school requirements for next week"),
    topicSimilarity("School requirements", "Check school requirements for next week"),
  );
});

test("shared clustering keeps the established conservative threshold", () => {
  const clusters = clusterByTopic([
    { text: "School requirements" },
    { text: "Check school requirements for next week" },
    { text: "Book dentist" },
  ], (item) => item.text);

  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].items.length, 2);
  assert.equal(clusters[1].items.length, 1);
});
