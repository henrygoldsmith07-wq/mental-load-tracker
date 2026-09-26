import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  clusterByTopic,
  topicSimilarity,
  topicTokens,
} from "../src/lib/textSimilarity.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = (relative) => fs.readFile(path.join(root, relative), "utf8");

test("shared topic matching keeps equivalent household wording together", () => {
  assert.deepEqual(
    topicTokens("Check school requirements"),
    ["school", "requirement"],
  );
  assert.ok(
    topicSimilarity(
      "School requirements",
      "Check school requirements for next week",
    ) >= 0.56,
  );
});

test("shared clustering keeps the established conservative threshold", () => {
  const clusters = clusterByTopic(
    [
      { text: "School requirements" },
      { text: "Check school requirements for next week" },
      { text: "Book dentist" },
    ],
    (item) => item.text,
  );

  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].items.length, 2);
  assert.equal(clusters[1].items.length, 1);
});

test("memory and forecast both depend on the shared matcher", async () => {
  const [memory, forecast] = await Promise.all([
    source("src/lib/memory.ts"),
    source("src/lib/forecast.mjs"),
  ]);
  assert.match(memory, /topicSimilarity/);
  assert.match(memory, /topicTokens/);
  assert.match(memory, /clusterByTopic/);
  assert.match(forecast, /topicTokens/);
  assert.match(forecast, /clusterByTopic/);
  assert.doesNotMatch(forecast, /const STOP_WORDS/);
});
